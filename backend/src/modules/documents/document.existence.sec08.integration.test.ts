import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { DocumentContentService } from "../document-content/document-content.service.js";
import { DocumentVersionService } from "../document-versions/document-version.service.js";
import { CommentService } from "../comments/comment.service.js";
import { WorkspaceRole, CommentTargetType } from "../../generated/prisma/client.js";
import { ForbiddenError, NotFoundError } from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// SEC-08 integration — Real PostgreSQL via the app's Prisma client.
// Real content, version and comment services (and the access resolver); nothing is mocked.
// The membership-scoped document lookup is exercised against real rows. Tests run
// sequentially (Vitest default within a file) and share one read-mostly seed.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-sec08-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

// ─── Helpers ─────────────────────────────────────────────────────────────────

const contentService = new DocumentContentService();
const versionService = new DocumentVersionService();
const commentService = new CommentService();

function uniqueName(label: string): string {
  return `${TEST_PREFIX}${label}-${randomUUID()}`;
}

async function createUser(label: string) {
  return prisma.user.create({
    data: {
      email: `${uniqueName(label)}@test.local`,
      name: label,
      passwordHash: PASSWORD_HASH,
      isEmailVerified: true,
      verifiedAt: new Date(),
    },
  });
}

/** A document with content (revision 1), version 1 and one comment by `commenterId`. */
async function createDocumentWithData(workspaceId: string, createdById: string, commenterId: string) {
  const document = await prisma.document.create({
    data: { workspaceId, name: uniqueName("doc"), createdById },
  });
  const [, , comment] = await Promise.all([
    prisma.documentContent.create({ data: { documentId: document.id, content: { text: "body" } } }),
    prisma.documentVersion.create({
      data: { documentId: document.id, versionNumber: 1, content: { text: "body" }, createdById },
    }),
    prisma.comment.create({
      data: {
        content: "original comment",
        authorId: commenterId,
        targetType: CommentTargetType.DOCUMENT,
        targetId: document.id,
      },
    }),
  ]);
  return { document, comment };
}

/** Captures the rejection of `promise` (fails the test if it resolves). */
async function errorOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error("Expected the operation to be rejected");
}

/** Everything a successful mutation would change on a document. */
async function documentState(documentId: string) {
  const [content, versions, comments] = await Promise.all([
    prisma.documentContent.findUnique({ where: { documentId } }),
    prisma.documentVersion.count({ where: { documentId } }),
    prisma.comment.findMany({
      where: { targetType: CommentTargetType.DOCUMENT, targetId: documentId },
      orderBy: { id: "asc" },
    }),
  ]);
  return { revision: content?.revision, content: content?.content, versions, comments };
}

async function deleteTestData(): Promise<void> {
  // Workspaces cascade memberships, documents (content, versions, access).
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  // Users cascade the comments they authored.
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

// ─── Seed ────────────────────────────────────────────────────────────────────

let editor: { id: string }; // EDITOR in workspace A
let viewer: { id: string }; // VIEWER in workspace A
let commenter: { id: string }; // EDITOR in workspace A, author of A's comment
let outsider: { id: string }; // OWNER of workspace B, not a member of A
let homeless: { id: string }; // member of no workspace at all
let docA: { id: string };
let commentA: { id: string };
let docB: { id: string };
let commentB: { id: string };

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestData();

  [editor, viewer, commenter, outsider, homeless] = await Promise.all([
    createUser("editor"),
    createUser("viewer"),
    createUser("commenter"),
    createUser("outsider"),
    createUser("homeless"),
  ]);

  const [workspaceA, workspaceB] = await Promise.all([
    prisma.workspace.create({ data: { name: uniqueName("workspace-a") } }),
    prisma.workspace.create({ data: { name: uniqueName("workspace-b") } }),
  ]);
  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId: workspaceA.id, userId: editor.id, role: WorkspaceRole.EDITOR },
      { workspaceId: workspaceA.id, userId: viewer.id, role: WorkspaceRole.VIEWER },
      { workspaceId: workspaceA.id, userId: commenter.id, role: WorkspaceRole.EDITOR },
      { workspaceId: workspaceB.id, userId: outsider.id, role: WorkspaceRole.OWNER },
    ],
  });

  const a = await createDocumentWithData(workspaceA.id, editor.id, commenter.id);
  const b = await createDocumentWithData(workspaceB.id, outsider.id, outsider.id);
  docA = a.document;
  commentA = a.comment;
  docB = b.document;
  commentB = b.comment;
}, 90_000);

afterAll(async () => {
  await deleteTestData();
}, 60_000);

// Every document-centric operation, for a caller and a document ID.
const OPERATIONS: Record<string, (documentId: string, userId: string) => Promise<unknown>> = {
  getContent: (d, u) => contentService.getContent(d, u),
  updateContent: (d, u) => contentService.updateContent(d, u, { content: { hijack: true }, revision: 1 }),
  createVersion: (d, u) => versionService.createVersion(d, u, { expectedRevision: 1 }),
  listVersions: (d, u) => versionService.listVersions(d, u),
  getVersionByNumber: (d, u) => versionService.getVersionByNumber(d, 1, u),
  restoreVersion: (d, u) => versionService.restoreVersion(d, 1, u, { expectedRevision: 1 }),
  createComment: (d, u) => commentService.createComment(u, { content: "probe", targetType: "DOCUMENT", targetId: d }),
  getComments: (d, u) => commentService.getComments(u, { targetType: "DOCUMENT", targetId: d }),
};

describe("Document existence is not disclosed to non-members — real PostgreSQL (SEC-08)", { timeout: 60_000 }, () => {
  it.each(Object.keys(OPERATIONS))(
    "%s: a document in another workspace and a nonexistent document fail identically",
    async (name) => {
      const operation = OPERATIONS[name]!;
      const before = await documentState(docB.id);

      // A member of workspace A probing workspace B's document, and a user with no workspaces
      for (const prober of [editor, homeless]) {
        const foreign = await errorOf(operation(docB.id, prober.id));
        const missing = await errorOf(operation(randomUUID(), prober.id));

        expect(foreign).toBeInstanceOf(NotFoundError);
        expect(missing).toBeInstanceOf(NotFoundError);
        expect(foreign.message).toBe("Document not found");
        expect(foreign.message).toBe(missing.message);
        expect((foreign as NotFoundError).statusCode).toBe((missing as NotFoundError).statusCode);
      }

      // Nothing about workspace B's document changed
      expect(await documentState(docB.id)).toEqual(before);
    },
  );

  it.each([
    ["updateComment", (id: string, u: string) => commentService.updateComment(id, u, { content: "hijack" })],
    ["deleteComment", (id: string, u: string) => commentService.deleteComment(id, u)],
  ] as const)(
    "%s: a comment on another workspace's document and a nonexistent comment fail identically",
    async (_name, operation) => {
      for (const prober of [editor, homeless]) {
        const foreign = await errorOf(operation(commentB.id, prober.id));
        const missing = await errorOf(operation(randomUUID(), prober.id));

        expect(foreign).toBeInstanceOf(NotFoundError);
        expect(foreign.message).toBe("Comment not found");
        expect(foreign.message).toBe(missing.message);
      }

      const stored = await prisma.comment.findUnique({ where: { id: commentB.id } });
      expect(stored!.content).toBe("original comment");
    },
  );
});

describe("Members keep their existing behavior — real PostgreSQL (SEC-08)", { timeout: 60_000 }, () => {
  it("members can still read content, versions and comments of their workspace's document", async () => {
    for (const member of [editor, viewer]) {
      const content = await contentService.getContent(docA.id, member.id);
      expect(content.documentId).toBe(docA.id);

      const versions = await versionService.listVersions(docA.id, member.id);
      expect(versions.map((v) => v.versionNumber)).toContain(1);

      const version = await versionService.getVersionByNumber(docA.id, 1, member.id);
      expect(version.versionNumber).toBe(1);

      const { items: comments } = await commentService.getComments(member.id, { targetType: "DOCUMENT", targetId: docA.id });
      expect(comments.map((c) => c.id)).toContain(commentA.id);
    }
  });

  it("a workspace VIEWER still gets 403 for edit-level operations on a visible document", async () => {
    const before = await documentState(docA.id);

    for (const operation of ["updateContent", "createVersion", "restoreVersion", "createComment"]) {
      const error = await errorOf(OPERATIONS[operation]!(docA.id, viewer.id));
      expect(error).toBeInstanceOf(ForbiddenError);
    }

    expect(await documentState(docA.id)).toEqual(before);
  });

  it("a member who is not the comment author still gets 403 for update and delete", async () => {
    const update = await errorOf(commentService.updateComment(commentA.id, editor.id, { content: "hijack" }));
    expect(update).toBeInstanceOf(ForbiddenError);
    expect(update.message).toBe("You do not have permission to edit this comment");

    const remove = await errorOf(commentService.deleteComment(commentA.id, editor.id));
    expect(remove).toBeInstanceOf(ForbiddenError);
    expect(remove.message).toBe("You do not have permission to delete this comment");

    const stored = await prisma.comment.findUnique({ where: { id: commentA.id } });
    expect(stored!.content).toBe("original comment");
  });

  it("the author can still edit their own comment", async () => {
    const updated = await commentService.updateComment(commentA.id, commenter.id, { content: "edited by author" });
    expect(updated.content).toBe("edited by author");
  });
});
