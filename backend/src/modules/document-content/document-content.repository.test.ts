import { describe, it, expect, vi, beforeEach } from "vitest";
import { DocumentContentRepository } from "./document-content.repository.js";
import { prisma } from "../../lib/prisma.js";

// API-08: updateWithRevision locks the document, updates content with OCC and advances
// Document.updatedAt, all in one transaction. The real DocumentRepository lock helper runs
// against the mocked transaction client.
vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    $transaction: vi.fn(),
    documentContent: {
      updateManyAndReturn: vi.fn(),
      findUnique: vi.fn(),
    },
    document: { update: vi.fn() },
  },
}));

const mockTransaction = vi.mocked(prisma.$transaction) as unknown as ReturnType<typeof vi.fn>;

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const EARLIER = new Date("2026-11-01T00:00:00.000Z");

function contentRecord(revision: number, updatedAt: Date) {
  return {
    id: "content-1",
    documentId: DOCUMENT_ID,
    content: { v: revision },
    revision,
    createdAt: EARLIER,
    updatedAt,
  };
}

/** A transaction client: the document exists unless `documentExists` is false. */
function makeTx(documentExists = true) {
  return {
    $queryRaw: vi.fn().mockResolvedValue(documentExists ? [{ id: DOCUMENT_ID }] : []),
    documentContent: {
      updateManyAndReturn: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      // Real-time collaboration: rows with live Yjs state (0 = not a live document)
      count: vi.fn().mockResolvedValue(0),
    },
    document: { update: vi.fn().mockResolvedValue({ id: DOCUMENT_ID }) },
  };
}

let tx: ReturnType<typeof makeTx>;
const repository = new DocumentContentRepository();

function runInTransaction(client: ReturnType<typeof makeTx>) {
  mockTransaction.mockImplementation(async (callback: (t: unknown) => unknown) => callback(client));
}

beforeEach(() => {
  vi.resetAllMocks();
  tx = makeTx();
  runInTransaction(tx);
});

describe("DocumentContentRepository.updateWithRevision (API-08)", () => {
  it("runs in one transaction with { maxWait: 10000, timeout: 10000 }", async () => {
    tx.documentContent.updateManyAndReturn.mockResolvedValue([contentRecord(2, new Date())]);

    await repository.updateWithRevision(DOCUMENT_ID, 1, { v: 2 });

    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(mockTransaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 10000,
      timeout: 10000,
    });
  });

  it("locks the document FOR NO KEY UPDATE before touching the content row", async () => {
    tx.documentContent.updateManyAndReturn.mockResolvedValue([contentRecord(2, new Date())]);

    await repository.updateWithRevision(DOCUMENT_ID, 1, { v: 2 });

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = tx.$queryRaw.mock.calls[0]!;
    const sql = (strings as readonly string[]).join("?");
    expect(sql).toContain('FROM "documents"');
    expect(sql).toContain("FOR NO KEY UPDATE");
    expect(values).toEqual([DOCUMENT_ID]);

    const lockOrder = tx.$queryRaw.mock.invocationCallOrder[0]!;
    const contentOrder = tx.documentContent.updateManyAndReturn.mock.invocationCallOrder[0]!;
    const documentOrder = tx.document.update.mock.invocationCallOrder[0]!;
    expect(lockOrder).toBeLessThan(contentOrder);
    expect(contentOrder).toBeLessThan(documentOrder);
  });

  it("success: keeps the OCC update, returns the record, and gives both rows the same `now`", async () => {
    const updated = contentRecord(4, new Date());
    tx.documentContent.updateManyAndReturn.mockResolvedValue([updated]);

    const result = await repository.updateWithRevision(DOCUMENT_ID, 3, { v: 4 });

    expect(result).toEqual({ status: "SUCCESS", data: updated });

    const [contentArgs] = tx.documentContent.updateManyAndReturn.mock.calls[0]!;
    expect(contentArgs).toEqual({
      where: { documentId: DOCUMENT_ID, revision: 3, yjsState: null },
      data: {
        content: { v: 4 },
        revision: { increment: 1 },
        updatedAt: expect.any(Date),
      },
    });

    expect(tx.document.update).toHaveBeenCalledTimes(1);
    const [documentArgs] = tx.document.update.mock.calls[0]!;
    expect(documentArgs).toEqual({
      where: { id: DOCUMENT_ID },
      data: { updatedAt: expect.any(Date) },
    });
    // The very same timestamp instance is written to both rows
    expect(documentArgs.data.updatedAt).toBe(contentArgs.data.updatedAt);
  });

  it("uses only the transaction client, never the root Prisma client", async () => {
    tx.documentContent.updateManyAndReturn.mockResolvedValue([contentRecord(2, new Date())]);

    await repository.updateWithRevision(DOCUMENT_ID, 1, { v: 2 });

    expect(vi.mocked(prisma.documentContent.updateManyAndReturn)).not.toHaveBeenCalled();
    expect(vi.mocked(prisma.documentContent.findUnique)).not.toHaveBeenCalled();
    expect(vi.mocked(prisma.document.update)).not.toHaveBeenCalled();
  });

  it("CONFLICT: stale revision returns the current revision and does not touch Document.updatedAt", async () => {
    tx.documentContent.findUnique.mockResolvedValue({ revision: 5 });

    const result = await repository.updateWithRevision(DOCUMENT_ID, 3, { v: 4 });

    expect(result).toEqual({ status: "CONFLICT", currentRevision: 5 });
    expect(tx.documentContent.findUnique).toHaveBeenCalledWith({
      where: { documentId: DOCUMENT_ID },
      select: { revision: true },
    });
    expect(tx.document.update).not.toHaveBeenCalled();
  });

  it("LIVE_DOCUMENT: a document with live Yjs state refuses REST writes without touching anything", async () => {
    tx.documentContent.findUnique.mockResolvedValue({ revision: 3 });
    tx.documentContent.count.mockResolvedValue(1);

    const result = await repository.updateWithRevision(DOCUMENT_ID, 3, { v: 4 });

    expect(result).toEqual({ status: "LIVE_DOCUMENT" });
    expect(tx.documentContent.count).toHaveBeenCalledWith({
      where: { documentId: DOCUMENT_ID, yjsState: { not: null } },
    });
    expect(tx.document.update).not.toHaveBeenCalled();
  });

  it("NOT_FOUND: missing content row does not touch Document.updatedAt", async () => {
    const result = await repository.updateWithRevision(DOCUMENT_ID, 1, { v: 2 });

    expect(result).toEqual({ status: "NOT_FOUND" });
    expect(tx.documentContent.updateManyAndReturn).toHaveBeenCalledTimes(1);
    expect(tx.document.update).not.toHaveBeenCalled();
  });

  it("missing document: returns NOT_FOUND without touching content or the document", async () => {
    tx = makeTx(false);
    runInTransaction(tx);

    const result = await repository.updateWithRevision(DOCUMENT_ID, 1, { v: 2 });

    expect(result).toEqual({ status: "NOT_FOUND" });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.documentContent.updateManyAndReturn).not.toHaveBeenCalled();
    expect(tx.documentContent.findUnique).not.toHaveBeenCalled();
    expect(tx.document.update).not.toHaveBeenCalled();
  });

  it("propagates database errors from inside the transaction (so it rolls back)", async () => {
    const failure = new Error("connection lost");
    tx.document.update.mockRejectedValue(failure);
    tx.documentContent.updateManyAndReturn.mockResolvedValue([contentRecord(2, new Date())]);

    await expect(repository.updateWithRevision(DOCUMENT_ID, 1, { v: 2 })).rejects.toBe(failure);
  });
});
