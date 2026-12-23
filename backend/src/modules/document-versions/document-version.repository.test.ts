import { describe, it, expect, vi, beforeEach } from "vitest";
import { DocumentVersionRepository } from "./document-version.repository.js";
import { MAX_SAVED_VERSIONS_PER_DOCUMENT } from "./document-version.validator.js";
import { prisma } from "../../lib/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";

// DATA-01: version-number collision detection and retry, using errors shaped exactly like the
// ones Prisma 7.10 produces with @prisma/adapter-pg:
//
//   PrismaClientKnownRequestError {
//     code: "P2002",
//     meta: {
//       driverAdapterError: DriverAdapterError {         // Error subclass, name "DriverAdapterError"
//         cause: {                                       // adapter-pg convertDriverError(pgError)
//           originalCode: "23505", originalMessage, kind: "UniqueConstraintViolation",
//           constraint: { index: "<constraint name>" }   // or { fields: [...] } without a name
//           table: "document_versions",
//         },
//       },
//       table: "document_versions",
//     },
//   }
//
// The DriverAdapterError class lives in @prisma/driver-adapter-utils, a transitive dependency we
// do not import directly; an Error with the same name and `cause` is structurally identical.
// The real end-to-end shape is covered by document-version.collision.integration.test.ts.

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    documentVersion: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
      deleteMany: vi.fn(),
      delete: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}));

const mockFindFirst = vi.mocked(prisma.documentVersion.findFirst) as unknown as ReturnType<typeof vi.fn>;
const mockFindMany = vi.mocked(prisma.documentVersion.findMany) as unknown as ReturnType<typeof vi.fn>;
const mockCreate = vi.mocked(prisma.documentVersion.create) as unknown as ReturnType<typeof vi.fn>;
const mockCount = vi.mocked(prisma.documentVersion.count) as unknown as ReturnType<typeof vi.fn>;
const mockDeleteMany = vi.mocked(prisma.documentVersion.deleteMany) as unknown as ReturnType<typeof vi.fn>;
const mockTransaction = vi.mocked(prisma.$transaction) as unknown as ReturnType<typeof vi.fn>;

/**
 * createVersion runs in a transaction: every attempt gets a client whose document lock succeeds
 * (unless `exists` is false) and whose version calls are the top-level mocks above, with `saved`
 * versions already kept (below the cap by default).
 */
function passThroughTransaction(options: { saved?: number; exists?: boolean } = {}) {
  mockCount.mockResolvedValue(options.saved ?? 0);
  mockDeleteMany.mockResolvedValue({ count: 0 });
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValue(options.exists === false ? [] : [{ id: DOCUMENT_ID }]),
    documentVersion: prisma.documentVersion,
  };
  mockTransaction.mockImplementation(async (callback: (t: unknown) => unknown) => callback(tx));
  return tx;
}

const VERSION_INDEX = "document_versions_documentId_versionNumber_key";
const DOCUMENT_ID = "doc-1";
const ACTOR_ID = "user-1";
const NOW = new Date("2026-11-01T00:00:00.000Z");

/** A P2002 exactly as produced by Prisma 7.10 + @prisma/adapter-pg for a unique violation. */
function adapterUniqueViolation(constraint: { index: string } | { fields: string[] }) {
  const name = "index" in constraint ? constraint.index : constraint.fields.join(", ");
  const driverAdapterError = Object.assign(new Error("UniqueConstraintViolation"), {
    name: "DriverAdapterError",
    cause: {
      originalCode: "23505",
      originalMessage: `duplicate key value violates unique constraint "${name}"`,
      kind: "UniqueConstraintViolation",
      constraint,
      table: "document_versions",
    },
  });
  return new Prisma.PrismaClientKnownRequestError(`Unique constraint failed on the constraint: \`${name}\``, {
    code: "P2002",
    clientVersion: "7.10.0",
    meta: { driverAdapterError, table: "document_versions" },
  });
}

function versionRecord(versionNumber: number) {
  return {
    id: `version-${versionNumber}`,
    documentId: DOCUMENT_ID,
    versionNumber,
    content: { v: versionNumber },
    createdById: ACTOR_ID,
    createdAt: NOW,
    createdBy: { id: ACTOR_ID, email: "actor@example.com", name: "Actor" },
  };
}

const repository = new DocumentVersionRepository();

beforeEach(() => {
  vi.resetAllMocks();
});

describe("DocumentVersionRepository.listVersions — bounded pagination (API-03A)", () => {
  beforeEach(() => {
    mockFindMany.mockResolvedValue([]);
  });

  /** The single findMany argument of the most recent call. */
  function lastQuery() {
    expect(mockFindMany).toHaveBeenCalledTimes(1);
    return mockFindMany.mock.calls[0][0];
  }

  it("uses take: 20 and skip: 0 when called without options", async () => {
    await repository.listVersions(DOCUMENT_ID);

    expect(lastQuery()).toMatchObject({
      where: { documentId: DOCUMENT_ID },
      orderBy: { versionNumber: "desc" },
      take: 20,
      skip: 0,
    });
  });

  it("uses take: 20 and skip: 0 for an empty options object", async () => {
    await repository.listVersions(DOCUMENT_ID, {});

    expect(lastQuery()).toMatchObject({ take: 20, skip: 0 });
  });

  it("defaults only the missing value", async () => {
    await repository.listVersions(DOCUMENT_ID, { offset: 40 });
    expect(lastQuery()).toMatchObject({ take: 20, skip: 40 });

    mockFindMany.mockClear();
    await repository.listVersions(DOCUMENT_ID, { limit: 5 });
    expect(lastQuery()).toMatchObject({ take: 5, skip: 0 });
  });

  it("preserves explicit limit and offset", async () => {
    await repository.listVersions(DOCUMENT_ID, { limit: 100, offset: 10 });

    expect(lastQuery()).toMatchObject({
      where: { documentId: DOCUMENT_ID },
      orderBy: { versionNumber: "desc" },
      take: 100,
      skip: 10,
    });
  });

  it("never issues an unlimited query and keeps the summary projection without content", async () => {
    await repository.listVersions(DOCUMENT_ID, { limit: undefined, offset: undefined });

    const query = lastQuery();
    expect(typeof query.take).toBe("number");
    expect(query.take).toBe(20);
    expect(query.select).toMatchObject({
      id: true,
      documentId: true,
      versionNumber: true,
      createdById: true,
      createdAt: true,
    });
    expect(query.select).not.toHaveProperty("content");
  });
});

describe("DocumentVersionRepository.createVersion — collision retry (DATA-01)", () => {
  beforeEach(() => {
    passThroughTransaction();
  });

  it("runs each attempt in its own transaction", async () => {
    mockFindFirst.mockResolvedValueOnce({ versionNumber: 3 }).mockResolvedValueOnce({ versionNumber: 4 });
    mockCreate
      .mockRejectedValueOnce(adapterUniqueViolation({ index: VERSION_INDEX }))
      .mockResolvedValueOnce(versionRecord(5));

    await repository.createVersion(DOCUMENT_ID, { v: 5 }, ACTOR_ID);

    expect(mockTransaction).toHaveBeenCalledTimes(2);
    expect(mockTransaction).toHaveBeenCalledWith(expect.any(Function), { maxWait: 10000, timeout: 10000 });
  });

  it("recognizes an adapter-shaped collision on the version index, re-reads the latest number and retries", async () => {
    mockFindFirst
      .mockResolvedValueOnce({ versionNumber: 3 }) // attempt 1: next = 4
      .mockResolvedValueOnce({ versionNumber: 4 }); // attempt 2 re-reads: next = 5
    mockCreate
      .mockRejectedValueOnce(adapterUniqueViolation({ index: VERSION_INDEX }))
      .mockResolvedValueOnce(versionRecord(5));

    const result = await repository.createVersion(DOCUMENT_ID, { v: 5 }, ACTOR_ID);

    expect(result).toEqual({ status: "SUCCESS", data: versionRecord(5) });
    expect(mockFindFirst).toHaveBeenCalledTimes(2);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockCreate.mock.calls[0][0].data.versionNumber).toBe(4);
    expect(mockCreate.mock.calls[1][0].data.versionNumber).toBe(5);
  });

  it("returns VERSION_NUMBER_CONFLICT after the configured 3 attempts", async () => {
    mockFindFirst.mockResolvedValue({ versionNumber: 3 });
    mockCreate.mockRejectedValue(adapterUniqueViolation({ index: VERSION_INDEX }));

    const result = await repository.createVersion(DOCUMENT_ID, { v: 4 }, ACTOR_ID);

    expect(result).toEqual({ status: "VERSION_NUMBER_CONFLICT" });
    expect(mockCreate).toHaveBeenCalledTimes(3);
    expect(mockFindFirst).toHaveBeenCalledTimes(3);
  });

  it("rethrows a P2002 for another unique index without retrying", async () => {
    mockFindFirst.mockResolvedValue({ versionNumber: 3 });
    const other = adapterUniqueViolation({ index: "document_versions_pkey" });
    mockCreate.mockRejectedValue(other);

    await expect(repository.createVersion(DOCUMENT_ID, { v: 4 }, ACTOR_ID)).rejects.toBe(other);
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it("rethrows a non-P2002 database error without retrying", async () => {
    mockFindFirst.mockResolvedValue(null);
    const fkError = new Prisma.PrismaClientKnownRequestError("Foreign key constraint violated", {
      code: "P2003",
      clientVersion: "7.10.0",
      meta: {
        driverAdapterError: Object.assign(new Error("ForeignKeyConstraintViolation"), {
          name: "DriverAdapterError",
          cause: {
            originalCode: "23503",
            kind: "ForeignKeyConstraintViolation",
            constraint: { index: "document_versions_documentId_fkey" },
          },
        }),
      },
    });
    mockCreate.mockRejectedValue(fkError);

    await expect(repository.createVersion(DOCUMENT_ID, { v: 1 }, ACTOR_ID)).rejects.toBe(fkError);
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it("rethrows a non-Prisma error without retrying", async () => {
    mockFindFirst.mockResolvedValue(null);
    const networkError = new Error("Connection terminated unexpectedly");
    mockCreate.mockRejectedValue(networkError);

    await expect(repository.createVersion(DOCUMENT_ID, { v: 1 }, ACTOR_ID)).rejects.toBe(networkError);
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it("recognizes the adapter { fields } form (no constraint name), including PostgreSQL's quoted identifiers", async () => {
    mockFindFirst.mockResolvedValueOnce({ versionNumber: 1 }).mockResolvedValueOnce({ versionNumber: 2 });
    mockCreate
      .mockRejectedValueOnce(adapterUniqueViolation({ fields: ['"documentId"', '"versionNumber"'] }))
      .mockResolvedValueOnce(versionRecord(3));

    const result = await repository.createVersion(DOCUMENT_ID, { v: 3 }, ACTOR_ID);

    expect(result.status).toBe("SUCCESS");
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it("does not treat a { fields } violation on other columns as a version collision", async () => {
    mockFindFirst.mockResolvedValue({ versionNumber: 1 });
    const other = adapterUniqueViolation({ fields: ['"id"'] });
    mockCreate.mockRejectedValue(other);

    await expect(repository.createVersion(DOCUMENT_ID, { v: 2 }, ACTOR_ID)).rejects.toBe(other);
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it("treats a P2002 with missing or malformed adapter metadata as not a version collision", async () => {
    mockFindFirst.mockResolvedValue({ versionNumber: 1 });
    const malformed = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "7.10.0",
      meta: { driverAdapterError: "not-an-object" },
    });
    mockCreate.mockRejectedValue(malformed);

    await expect(repository.createVersion(DOCUMENT_ID, { v: 2 }, ACTOR_ID)).rejects.toBe(malformed);
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it("still honors the legacy meta.target form", async () => {
    mockFindFirst.mockResolvedValueOnce({ versionNumber: 1 }).mockResolvedValueOnce({ versionNumber: 2 });
    mockCreate
      .mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
          code: "P2002",
          clientVersion: "7.10.0",
          meta: { target: ["documentId", "versionNumber"] },
        }),
      )
      .mockResolvedValueOnce(versionRecord(3));

    const result = await repository.createVersion(DOCUMENT_ID, { v: 3 }, ACTOR_ID);

    expect(result.status).toBe("SUCCESS");
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });
});

describe("DocumentVersionRepository.restoreVersion — collision retry (DATA-01)", () => {
  /** A fresh transaction client whose version insert behaves as `create` dictates. */
  function makeTx(create: ReturnType<typeof vi.fn>) {
    return {
      // API-08: the document lock and the parent timestamp update
      $queryRaw: vi.fn().mockResolvedValue([{ id: DOCUMENT_ID }]),
      document: { update: vi.fn().mockResolvedValue({ id: DOCUMENT_ID }) },
      documentVersion: {
        findUnique: vi.fn().mockResolvedValue({ ...versionRecord(1), content: { restored: true } }),
        findFirst: vi.fn().mockResolvedValue({ versionNumber: 5 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        // Version cap: below it unless a test says otherwise
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
        create,
      },
      documentContent: {
        updateManyAndReturn: vi.fn().mockResolvedValue([
          { id: "content-1", documentId: DOCUMENT_ID, content: { restored: true }, revision: 8, createdAt: NOW, updatedAt: NOW },
        ]),
        findUnique: vi.fn(),
      },
    };
  }

  it("retries a genuine version-number collision in a fresh transaction", async () => {
    const tx1 = makeTx(vi.fn().mockRejectedValue(adapterUniqueViolation({ index: VERSION_INDEX })));
    const tx2 = makeTx(vi.fn().mockResolvedValue(versionRecord(7)));
    // Prisma rolls the transaction back and rejects with the callback's error
    mockTransaction
      .mockImplementationOnce(async (callback: (tx: unknown) => unknown) => callback(tx1))
      .mockImplementationOnce(async (callback: (tx: unknown) => unknown) => callback(tx2));

    const result = await repository.restoreVersion(DOCUMENT_ID, 1, 7, ACTOR_ID);

    expect(result.status).toBe("SUCCESS");
    expect(mockTransaction).toHaveBeenCalledTimes(2);
    expect(mockTransaction).toHaveBeenNthCalledWith(2, expect.any(Function), { maxWait: 10000, timeout: 15000 });
    // The second attempt re-ran the whole transaction (OCC update and next-number read) on a new client
    expect(tx2.documentContent.updateManyAndReturn).toHaveBeenCalledOnce();
    expect(tx2.documentVersion.findFirst).toHaveBeenCalledOnce();
    expect(tx2.documentVersion.create).toHaveBeenCalledOnce();
  });

  it("does not retry an unrelated unique-constraint violation", async () => {
    const other = adapterUniqueViolation({ index: "document_versions_pkey" });
    const tx1 = makeTx(vi.fn().mockRejectedValue(other));
    mockTransaction.mockImplementationOnce(async (callback: (tx: unknown) => unknown) => callback(tx1));

    await expect(repository.restoreVersion(DOCUMENT_ID, 1, 7, ACTOR_ID)).rejects.toBe(other);
    expect(mockTransaction).toHaveBeenCalledTimes(1);
  });

  it("returns VERSION_NUMBER_CONFLICT after 3 colliding transactions", async () => {
    mockTransaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
      callback(makeTx(vi.fn().mockRejectedValue(adapterUniqueViolation({ index: VERSION_INDEX })))),
    );

    const result = await repository.restoreVersion(DOCUMENT_ID, 1, 7, ACTOR_ID);

    expect(result).toEqual({ status: "VERSION_NUMBER_CONFLICT" });
    expect(mockTransaction).toHaveBeenCalledTimes(3);
  });

  // ─── API-08: document lock and parent timestamp ───────────────────────────
  describe("document lock and Document.updatedAt (API-08)", () => {
    function runOnce(tx: ReturnType<typeof makeTx>) {
      mockTransaction.mockImplementationOnce(async (callback: (t: unknown) => unknown) => callback(tx));
    }

    it("locks the document FOR NO KEY UPDATE before reading the version or touching content", async () => {
      const tx = makeTx(vi.fn().mockResolvedValue(versionRecord(6)));
      runOnce(tx);

      await repository.restoreVersion(DOCUMENT_ID, 1, 7, ACTOR_ID);

      const [strings, ...values] = tx.$queryRaw.mock.calls[0]!;
      const sql = (strings as readonly string[]).join("?");
      expect(sql).toContain('FROM "documents"');
      expect(sql).toContain("FOR NO KEY UPDATE");
      expect(values).toEqual([DOCUMENT_ID]);

      const lockOrder = tx.$queryRaw.mock.invocationCallOrder[0]!;
      expect(lockOrder).toBeLessThan(tx.documentVersion.findUnique.mock.invocationCallOrder[0]!);
      expect(lockOrder).toBeLessThan(tx.documentContent.updateManyAndReturn.mock.invocationCallOrder[0]!);
    });

    it("a successful restore advances Document.updatedAt with the same `now` as the content", async () => {
      const tx = makeTx(vi.fn().mockResolvedValue(versionRecord(6)));
      runOnce(tx);

      const result = await repository.restoreVersion(DOCUMENT_ID, 1, 7, ACTOR_ID);

      expect(result.status).toBe("SUCCESS");
      expect(tx.document.update).toHaveBeenCalledTimes(1);
      const [contentArgs] = tx.documentContent.updateManyAndReturn.mock.calls[0]!;
      const [documentArgs] = tx.document.update.mock.calls[0]!;
      expect(contentArgs).toMatchObject({
        where: { documentId: DOCUMENT_ID, revision: 7 },
        data: { content: { restored: true }, revision: { increment: 1 }, updatedAt: expect.any(Date) },
      });
      expect(documentArgs).toEqual({
        where: { id: DOCUMENT_ID },
        data: { updatedAt: expect.any(Date) },
      });
      expect(documentArgs.data.updatedAt).toBe(contentArgs.data.updatedAt);
      // The timestamp is advanced after the content update, before the restore snapshot insert
      const documentOrder = tx.document.update.mock.invocationCallOrder[0]!;
      expect(documentOrder).toBeGreaterThan(tx.documentContent.updateManyAndReturn.mock.invocationCallOrder[0]!);
      expect(documentOrder).toBeLessThan(tx.documentVersion.create.mock.invocationCallOrder[0]!);
    });

    it("CONTENT_CONFLICT does not touch Document.updatedAt", async () => {
      const tx = makeTx(vi.fn());
      tx.documentContent.updateManyAndReturn.mockResolvedValue([]);
      tx.documentContent.findUnique.mockResolvedValue({ revision: 9 });
      runOnce(tx);

      const result = await repository.restoreVersion(DOCUMENT_ID, 1, 7, ACTOR_ID);

      expect(result).toEqual({ status: "CONTENT_CONFLICT", currentRevision: 9 });
      expect(tx.document.update).not.toHaveBeenCalled();
      expect(tx.documentVersion.create).not.toHaveBeenCalled();
    });

    it("CONTENT_NOT_FOUND does not touch Document.updatedAt", async () => {
      const tx = makeTx(vi.fn());
      tx.documentContent.updateManyAndReturn.mockResolvedValue([]);
      tx.documentContent.findUnique.mockResolvedValue(null);
      runOnce(tx);

      const result = await repository.restoreVersion(DOCUMENT_ID, 1, 7, ACTOR_ID);

      expect(result).toEqual({ status: "CONTENT_NOT_FOUND" });
      expect(tx.document.update).not.toHaveBeenCalled();
      expect(tx.documentVersion.create).not.toHaveBeenCalled();
    });

    it("VERSION_NOT_FOUND does not touch content or Document.updatedAt", async () => {
      const tx = makeTx(vi.fn());
      tx.documentVersion.findUnique.mockResolvedValue(null);
      runOnce(tx);

      const result = await repository.restoreVersion(DOCUMENT_ID, 99, 7, ACTOR_ID);

      expect(result).toEqual({ status: "VERSION_NOT_FOUND" });
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.documentContent.updateManyAndReturn).not.toHaveBeenCalled();
      expect(tx.document.update).not.toHaveBeenCalled();
    });

    it("a retried collision re-takes the lock and advances the timestamp once, in the successful transaction", async () => {
      const tx1 = makeTx(vi.fn().mockRejectedValue(adapterUniqueViolation({ index: VERSION_INDEX })));
      const tx2 = makeTx(vi.fn().mockResolvedValue(versionRecord(7)));
      runOnce(tx1);
      runOnce(tx2);

      const result = await repository.restoreVersion(DOCUMENT_ID, 1, 7, ACTOR_ID);

      expect(result.status).toBe("SUCCESS");
      // The first transaction rolled back (its document update is discarded with it)
      expect(tx1.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx2.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx2.document.update).toHaveBeenCalledTimes(1);
    });
  });

  // ─── Minimal history: optional revision, AUTO before restore, RESTORE kind ──
  describe("minimal history", () => {
    function runOnce(tx: ReturnType<typeof makeTx>) {
      mockTransaction.mockImplementationOnce(async (callback: (t: unknown) => unknown) => callback(tx));
    }

    it("without expectedRevision, updates whatever revision is current", async () => {
      const tx = makeTx(vi.fn().mockResolvedValue(versionRecord(6)));
      runOnce(tx);

      await repository.restoreVersion(DOCUMENT_ID, 1, undefined, ACTOR_ID);

      const [contentArgs] = tx.documentContent.updateManyAndReturn.mock.calls[0]!;
      expect(contentArgs.where).toEqual({ documentId: DOCUMENT_ID });
    });

    it("keeps the replaced content as the single AUTO version, then writes the RESTORE version", async () => {
      const create = vi.fn().mockResolvedValue(versionRecord(7));
      const tx = makeTx(create);
      tx.documentContent.findUnique.mockResolvedValueOnce({ content: proseMirror("current") });
      tx.documentVersion.findFirst
        .mockResolvedValueOnce({ versionNumber: 5 })
        .mockResolvedValueOnce({ content: proseMirror("older") });
      runOnce(tx);

      const result = await repository.restoreVersion(DOCUMENT_ID, 1, undefined, ACTOR_ID);

      expect(result.status).toBe("SUCCESS");
      expect(tx.documentVersion.deleteMany).toHaveBeenCalledWith({
        where: { documentId: DOCUMENT_ID, kind: "AUTO" },
      });
      expect(create).toHaveBeenCalledTimes(2);
      expect(create.mock.calls[0][0].data).toMatchObject({
        versionNumber: 6,
        kind: "AUTO",
        name: "Before restoring version 1",
        content: proseMirror("current"),
        createdById: null,
      });
      expect(create.mock.calls[1][0].data).toMatchObject({
        versionNumber: 7,
        kind: "RESTORE",
        name: "Restored from version 1",
        content: { restored: true },
        createdById: ACTOR_ID,
      });
      // The old AUTO is deleted before the new one is inserted
      expect(tx.documentVersion.deleteMany.mock.invocationCallOrder[0]!).toBeLessThan(
        create.mock.invocationCallOrder[0]!,
      );
    });

    it.each([
      ["the replaced content is empty", { type: "doc", content: [] }, null, { restored: true }],
      [
        "the replaced content equals the restored version",
        proseMirror("same"),
        null,
        proseMirror("same"),
      ],
      [
        "the replaced content equals the latest version",
        proseMirror("same"),
        proseMirror("same"),
        { restored: true },
      ],
    ])("keeps no AUTO version when %s", async (_label, previous, latestContent, target) => {
      const create = vi.fn().mockResolvedValue(versionRecord(6));
      const tx = makeTx(create);
      tx.documentVersion.findUnique.mockResolvedValue({ ...versionRecord(1), content: target });
      tx.documentContent.findUnique.mockResolvedValueOnce({ content: previous });
      tx.documentVersion.findFirst
        .mockResolvedValueOnce({ versionNumber: 5 })
        .mockResolvedValueOnce(latestContent ? { content: latestContent } : null);
      runOnce(tx);

      await repository.restoreVersion(DOCUMENT_ID, 1, 7, ACTOR_ID);

      expect(tx.documentVersion.deleteMany).not.toHaveBeenCalled();
      expect(create).toHaveBeenCalledTimes(1);
      expect(create.mock.calls[0][0].data).toMatchObject({ versionNumber: 6, kind: "RESTORE" });
    });
  });

  // ─── Version cap ──────────────────────────────────────────────────────────
  describe("version cap", () => {
    function runOnce(tx: ReturnType<typeof makeTx>) {
      mockTransaction.mockImplementationOnce(async (callback: (t: unknown) => unknown) => callback(tx));
    }

    it("at the cap, removes the oldest unnamed version (never the one being restored) before the RESTORE insert", async () => {
      const create = vi.fn().mockResolvedValue(versionRecord(6));
      const tx = makeTx(create);
      tx.documentVersion.count.mockResolvedValue(MAX_SAVED_VERSIONS_PER_DOCUMENT);
      tx.documentVersion.findMany.mockResolvedValue([{ id: "version-2" }]);
      runOnce(tx);

      const result = await repository.restoreVersion(DOCUMENT_ID, 1, 7, ACTOR_ID);

      expect(result.status).toBe("SUCCESS");
      expect(tx.documentVersion.findMany.mock.calls[0][0]).toMatchObject({
        where: { documentId: DOCUMENT_ID, versionNumber: { not: 1 } },
        orderBy: { versionNumber: "asc" },
        take: 1,
      });
      expect(tx.documentVersion.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ["version-2"] } },
      });
      expect(tx.documentVersion.deleteMany.mock.invocationCallOrder[0]!).toBeLessThan(
        create.mock.invocationCallOrder[0]!,
      );
    });

    it("refuses with LIMIT_REACHED, writing nothing, when every kept version is named", async () => {
      const create = vi.fn();
      const tx = makeTx(create);
      tx.documentVersion.count.mockResolvedValue(MAX_SAVED_VERSIONS_PER_DOCUMENT);
      tx.documentVersion.findMany.mockResolvedValue([]);
      runOnce(tx);

      const result = await repository.restoreVersion(DOCUMENT_ID, 1, 7, ACTOR_ID);

      expect(result).toEqual({ status: "LIMIT_REACHED" });
      expect(tx.documentContent.updateManyAndReturn).not.toHaveBeenCalled();
      expect(tx.document.update).not.toHaveBeenCalled();
      expect(tx.documentVersion.deleteMany).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    });
  });
});

function proseMirror(text: string) {
  return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] };
}

describe("DocumentVersionRepository.replaceAutoVersion — one automatic version per document", () => {
  function makeAutoTx(options: { exists?: boolean; latest?: unknown } = {}) {
    return {
      $queryRaw: vi
        .fn()
        .mockResolvedValue(options.exists === false ? [] : [{ id: DOCUMENT_ID }]),
      documentVersion: {
        findFirst: vi.fn().mockResolvedValue(options.latest ?? null),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockResolvedValue({ ...versionRecord(5), kind: "AUTO" }),
      },
    };
  }

  function runOnce(tx: ReturnType<typeof makeAutoTx>) {
    mockTransaction.mockImplementationOnce(async (callback: (t: unknown) => unknown) => callback(tx));
  }

  it("writes nothing for empty content (no transaction)", async () => {
    const result = await repository.replaceAutoVersion(
      DOCUMENT_ID,
      { type: "doc", content: [] },
      "Before last editing session",
    );

    expect(result).toEqual({ status: "UNCHANGED" });
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND when the document is gone", async () => {
    const tx = makeAutoTx({ exists: false });
    runOnce(tx);

    const result = await repository.replaceAutoVersion(DOCUMENT_ID, proseMirror("a"), "n");

    expect(result).toEqual({ status: "NOT_FOUND" });
    expect(tx.documentVersion.create).not.toHaveBeenCalled();
  });

  it("writes nothing when the content equals the latest version", async () => {
    const tx = makeAutoTx({ latest: { versionNumber: 4, content: proseMirror("a") } });
    runOnce(tx);

    const result = await repository.replaceAutoVersion(DOCUMENT_ID, proseMirror("a"), "n");

    expect(result).toEqual({ status: "UNCHANGED" });
    expect(tx.documentVersion.deleteMany).not.toHaveBeenCalled();
    expect(tx.documentVersion.create).not.toHaveBeenCalled();
  });

  it("deletes the previous AUTO version and inserts the new one with the next number", async () => {
    const tx = makeAutoTx({ latest: { versionNumber: 4, content: proseMirror("old") } });
    runOnce(tx);

    const result = await repository.replaceAutoVersion(
      DOCUMENT_ID,
      proseMirror("new"),
      "Before last editing session",
    );

    expect(result.status).toBe("SUCCESS");
    // The document is locked first
    expect(tx.$queryRaw.mock.invocationCallOrder[0]!).toBeLessThan(
      tx.documentVersion.findFirst.mock.invocationCallOrder[0]!,
    );
    expect(tx.documentVersion.deleteMany).toHaveBeenCalledWith({
      where: { documentId: DOCUMENT_ID, kind: "AUTO" },
    });
    expect(tx.documentVersion.create.mock.calls[0][0].data).toEqual({
      documentId: DOCUMENT_ID,
      versionNumber: 5,
      kind: "AUTO",
      name: "Before last editing session",
      content: proseMirror("new"),
      createdById: null,
    });
  });

  it("numbers the first version of a document 1", async () => {
    const tx = makeAutoTx();
    runOnce(tx);

    await repository.replaceAutoVersion(DOCUMENT_ID, proseMirror("a"), "n");

    expect(tx.documentVersion.create.mock.calls[0][0].data.versionNumber).toBe(1);
  });

  it("retries a version-number collision in a fresh transaction", async () => {
    const tx1 = makeAutoTx({ latest: { versionNumber: 4, content: proseMirror("old") } });
    tx1.documentVersion.create.mockRejectedValue(adapterUniqueViolation({ index: VERSION_INDEX }));
    const tx2 = makeAutoTx({ latest: { versionNumber: 5, content: proseMirror("old") } });
    runOnce(tx1);
    runOnce(tx2);

    const result = await repository.replaceAutoVersion(DOCUMENT_ID, proseMirror("new"), "n");

    expect(result.status).toBe("SUCCESS");
    expect(tx2.documentVersion.create.mock.calls[0][0].data.versionNumber).toBe(6);
  });
});

describe("DocumentVersionRepository.createVersion — kind and name", () => {
  beforeEach(() => {
    passThroughTransaction();
  });

  it("defaults to an unnamed MANUAL version", async () => {
    mockFindFirst.mockResolvedValue(null);
    mockCreate.mockResolvedValue(versionRecord(1));

    await repository.createVersion(DOCUMENT_ID, { v: 1 }, ACTOR_ID);

    expect(mockCreate.mock.calls[0][0].data).toMatchObject({ kind: "MANUAL", name: null });
  });

  it("stores the given kind and name", async () => {
    mockFindFirst.mockResolvedValue(null);
    mockCreate.mockResolvedValue(versionRecord(1));

    await repository.createVersion(DOCUMENT_ID, { v: 1 }, ACTOR_ID, { name: "Final draft" });

    expect(mockCreate.mock.calls[0][0].data).toMatchObject({ kind: "MANUAL", name: "Final draft" });
  });

  it("returns NOT_FOUND, writing nothing, when the document is gone", async () => {
    passThroughTransaction({ exists: false });

    const result = await repository.createVersion(DOCUMENT_ID, { v: 1 }, ACTOR_ID);

    expect(result).toEqual({ status: "NOT_FOUND" });
    expect(mockCount).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("can find the latest version ignoring the AUTO one", async () => {
    mockFindFirst.mockResolvedValue(null);

    await repository.findLatestByDocumentId(DOCUMENT_ID, { excludeAuto: true });

    expect(mockFindFirst.mock.calls[0][0].where).toEqual({
      documentId: DOCUMENT_ID,
      kind: { not: "AUTO" },
    });
  });
});

describe("DocumentVersionRepository.deleteVersion", () => {
  const mockDelete = vi.mocked(prisma.documentVersion.delete) as unknown as ReturnType<typeof vi.fn>;

  it("deletes by (documentId, versionNumber) and returns the number, kind and name", async () => {
    mockDelete.mockResolvedValue({ versionNumber: 3, kind: "MANUAL", name: "Final draft" });

    const result = await repository.deleteVersion(DOCUMENT_ID, 3);

    expect(result).toEqual({ versionNumber: 3, kind: "MANUAL", name: "Final draft" });
    expect(mockDelete).toHaveBeenCalledWith({
      where: { documentId_versionNumber: { documentId: DOCUMENT_ID, versionNumber: 3 } },
      select: { versionNumber: true, kind: true, name: true },
    });
  });

  it("returns null when the version does not exist (P2025)", async () => {
    mockDelete.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("No record was found for a delete.", {
        code: "P2025",
        clientVersion: "7.10.0",
      }),
    );

    expect(await repository.deleteVersion(DOCUMENT_ID, 99)).toBeNull();
  });

  it("rethrows any other error", async () => {
    const networkError = new Error("Connection terminated unexpectedly");
    mockDelete.mockRejectedValue(networkError);

    await expect(repository.deleteVersion(DOCUMENT_ID, 3)).rejects.toBe(networkError);
  });
});

describe("DocumentVersionRepository.createVersion — version cap", () => {
  const CAP = MAX_SAVED_VERSIONS_PER_DOCUMENT;

  it("is 100 saved versions per document", () => {
    expect(CAP).toBe(100);
  });

  it("locks the document before counting, and counts every version except the AUTO one", async () => {
    const tx = passThroughTransaction({ saved: 3 });
    mockFindFirst.mockResolvedValue({ versionNumber: 3 });
    mockCreate.mockResolvedValue(versionRecord(4));

    await repository.createVersion(DOCUMENT_ID, { v: 4 }, ACTOR_ID);

    expect(mockCount).toHaveBeenCalledWith({
      where: { documentId: DOCUMENT_ID, kind: { not: "AUTO" } },
    });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]!).toBeLessThan(
      mockCount.mock.invocationCallOrder[0]!,
    );
  });

  it("below the cap, removes nothing", async () => {
    passThroughTransaction({ saved: CAP - 1 });
    mockFindFirst.mockResolvedValue({ versionNumber: CAP - 1 });
    mockCreate.mockResolvedValue(versionRecord(CAP));

    const result = await repository.createVersion(DOCUMENT_ID, { v: CAP }, ACTOR_ID);

    expect(result.status).toBe("SUCCESS");
    expect(mockFindMany).not.toHaveBeenCalled();
    expect(mockDeleteMany).not.toHaveBeenCalled();
  });

  it("at the cap, removes the oldest unnamed version, then inserts with the next number", async () => {
    passThroughTransaction({ saved: CAP });
    mockFindMany.mockResolvedValue([{ id: "version-1" }]);
    mockFindFirst.mockResolvedValue({ versionNumber: 120 });
    mockCreate.mockResolvedValue(versionRecord(121));

    const result = await repository.createVersion(DOCUMENT_ID, { v: 121 }, ACTOR_ID);

    expect(result.status).toBe("SUCCESS");
    // Only versions nobody named: unnamed MANUAL, or RESTORE (named by the server)
    expect(mockFindMany).toHaveBeenCalledWith({
      where: {
        documentId: DOCUMENT_ID,
        OR: [{ kind: "MANUAL", name: null }, { kind: "RESTORE" }],
      },
      orderBy: { versionNumber: "asc" },
      take: 1,
      select: { id: true },
    });
    expect(mockDeleteMany).toHaveBeenCalledWith({ where: { id: { in: ["version-1"] } } });
    expect(mockCreate.mock.calls[0][0].data.versionNumber).toBe(121);
    // The next number is read before the delete, and the delete happens before the insert
    expect(mockFindFirst.mock.invocationCallOrder[0]!).toBeLessThan(
      mockDeleteMany.mock.invocationCallOrder[0]!,
    );
    expect(mockDeleteMany.mock.invocationCallOrder[0]!).toBeLessThan(
      mockCreate.mock.invocationCallOrder[0]!,
    );
  });

  it("over the cap (after it was lowered), asks for enough versions to get back under it", async () => {
    passThroughTransaction({ saved: CAP + 3 });
    mockFindMany.mockResolvedValue([{ id: "version-1" }, { id: "version-2" }]);
    mockFindFirst.mockResolvedValue({ versionNumber: 200 });
    mockCreate.mockResolvedValue(versionRecord(201));

    const result = await repository.createVersion(DOCUMENT_ID, { v: 201 }, ACTOR_ID);

    expect(result.status).toBe("SUCCESS");
    expect(mockFindMany.mock.calls[0][0].take).toBe(4);
    // Fewer were removable: those found are removed, and the count still does not grow
    expect(mockDeleteMany).toHaveBeenCalledWith({
      where: { id: { in: ["version-1", "version-2"] } },
    });
  });

  it("refuses with LIMIT_REACHED, writing nothing, when every kept version is named", async () => {
    passThroughTransaction({ saved: CAP });
    mockFindMany.mockResolvedValue([]);

    const result = await repository.createVersion(DOCUMENT_ID, { v: 1 }, ACTOR_ID, {
      name: "Another named one",
    });

    expect(result).toEqual({ status: "LIMIT_REACHED" });
    expect(mockDeleteMany).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });
});
