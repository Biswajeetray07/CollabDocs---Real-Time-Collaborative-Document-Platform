import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../../lib/prisma.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { DocumentVersionRepository } from "./document-version.repository.js";
import { DocumentContentRepository } from "../document-content/document-content.repository.js";
import { MAX_SAVED_VERSIONS_PER_DOCUMENT } from "./document-version.validator.js";

// ---------------------------------------------------------------------------
// Version cap against real PostgreSQL: the oldest unnamed versions are removed in the same
// transaction as the insert, named ones never are, the AUTO version is not counted, and a
// document whose kept versions are all named refuses new ones without writing anything.
// Each test has its own document; versions are seeded with one createMany.
// ---------------------------------------------------------------------------

const versionRepository = new DocumentVersionRepository();
const contentRepository = new DocumentContentRepository();

const CAP = MAX_SAVED_VERSIONS_PER_DOCUMENT;
const TEST_PREFIX = "integ-dvcap-";
const USER_EMAIL = `${TEST_PREFIX}editor@test.local`;

let userId: string;
let workspaceId: string;
const createdDocumentIds: string[] = [];

type Kind = "MANUAL" | "RESTORE" | "AUTO";

function proseMirror(text: string) {
  return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] };
}

async function createDocument(suffix: string): Promise<string> {
  const doc = await prisma.document.create({
    data: { workspaceId, name: `${TEST_PREFIX}${suffix}-${Date.now()}`, createdById: userId },
  });
  createdDocumentIds.push(doc.id);
  return doc.id;
}

/** Seeds versions 1..rows.length with the given kind and name, in one round trip. */
async function seed(documentId: string, rows: { kind: Kind; name: string | null }[]): Promise<void> {
  await prisma.documentVersion.createMany({
    data: rows.map((row, index) => ({
      documentId,
      versionNumber: index + 1,
      kind: row.kind,
      name: row.name,
      content: proseMirror(`v${index + 1}`),
      createdById: row.kind === "AUTO" ? null : userId,
    })),
  });
}

async function versionNumbers(documentId: string): Promise<number[]> {
  const rows = await prisma.documentVersion.findMany({
    where: { documentId },
    orderBy: { versionNumber: "asc" },
    select: { versionNumber: true },
  });
  return rows.map((row) => row.versionNumber);
}

async function savedCount(documentId: string): Promise<number> {
  return prisma.documentVersion.count({ where: { documentId, kind: { not: "AUTO" } } });
}

beforeAll(async () => {
  assertTestDatabaseSafety();

  // Leftovers from an interrupted run (deleting the user and workspace cascades the rest)
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: USER_EMAIL } });

  const user = await prisma.user.create({
    data: { email: USER_EMAIL, passwordHash: "$2b$10$placeholder_hash_for_integration_tests", name: "Cap Editor" },
  });
  userId = user.id;

  const workspace = await prisma.workspace.create({ data: { name: `${TEST_PREFIX}workspace` } });
  workspaceId = workspace.id;
}, 60_000);

afterAll(async () => {
  await prisma.document.deleteMany({ where: { id: { in: createdDocumentIds } } });
  await prisma.workspace.deleteMany({ where: { id: workspaceId } });
  await prisma.user.deleteMany({ where: { id: userId } });
}, 60_000);

describe("Integration: version cap", () => {
  it("removes the oldest unnamed versions, never named ones, and ignores the AUTO version", async () => {
    const documentId = await createDocument("prune");
    // v1 named by a person, v2 unnamed, v3 a restore, v4..v100 unnamed, v101 the AUTO version
    await seed(documentId, [
      { kind: "MANUAL", name: "Final draft" },
      { kind: "MANUAL", name: null },
      { kind: "RESTORE", name: "Restored from version 1" },
      ...Array.from({ length: CAP - 3 }, () => ({ kind: "MANUAL" as const, name: null })),
      { kind: "AUTO", name: "Before last editing session" },
    ]);
    expect(await savedCount(documentId)).toBe(CAP);

    const first = await versionRepository.createVersion(documentId, proseMirror("new 1"), userId);

    expect(first.status).toBe("SUCCESS");
    if (first.status === "SUCCESS") {
      expect(first.data.versionNumber).toBe(CAP + 2);
    }
    let numbers = await versionNumbers(documentId);
    expect(numbers).toContain(1); // named: kept
    expect(numbers).not.toContain(2); // oldest unnamed: removed
    expect(numbers).toContain(3);
    expect(numbers).toContain(CAP + 1); // AUTO: kept and not counted
    expect(await savedCount(documentId)).toBe(CAP);

    // The next save removes the restore version (named by the server, not by a person)
    const second = await versionRepository.createVersion(documentId, proseMirror("new 2"), userId, {
      name: "Second named",
    });

    expect(second.status).toBe("SUCCESS");
    numbers = await versionNumbers(documentId);
    expect(numbers).toContain(1);
    expect(numbers).not.toContain(3);
    expect(numbers.at(-1)).toBe(CAP + 3);
    expect(await savedCount(documentId)).toBe(CAP);
  }, 30_000);

  it("refuses a save and a restore, writing nothing, when every kept version is named", async () => {
    const documentId = await createDocument("full");
    await seed(
      documentId,
      Array.from({ length: CAP }, (_, index) => ({ kind: "MANUAL" as const, name: `Named ${index + 1}` })),
    );
    const content = await contentRepository.getOrCreate(documentId, proseMirror("current"));

    const saved = await versionRepository.createVersion(documentId, proseMirror("one more"), userId);
    const restored = await versionRepository.restoreVersion(documentId, 1, undefined, userId);

    expect(saved).toEqual({ status: "LIMIT_REACHED" });
    expect(restored).toEqual({ status: "LIMIT_REACHED" });
    expect(await savedCount(documentId)).toBe(CAP);
    expect(await prisma.documentVersion.count({ where: { documentId, kind: "AUTO" } })).toBe(0);
    const after = await prisma.documentContent.findUnique({ where: { documentId } });
    expect(after!.revision).toBe(content.revision);
    expect(after!.content).toEqual(proseMirror("current"));
  }, 30_000);

  it("a restore at the cap removes the oldest unnamed version but never the one being restored", async () => {
    const documentId = await createDocument("restore");
    // v1 unnamed (the one restored), v2 unnamed, the rest named
    await seed(documentId, [
      { kind: "MANUAL", name: null },
      { kind: "MANUAL", name: null },
      ...Array.from({ length: CAP - 2 }, (_, index) => ({
        kind: "MANUAL" as const,
        name: `Named ${index + 3}`,
      })),
    ]);
    await contentRepository.getOrCreate(documentId, proseMirror("current"));

    const result = await versionRepository.restoreVersion(documentId, 1, undefined, userId);

    expect(result.status).toBe("SUCCESS");
    const numbers = await versionNumbers(documentId);
    expect(numbers).toContain(1);
    expect(numbers).not.toContain(2);
    expect(await savedCount(documentId)).toBe(CAP);
  }, 30_000);
});
