import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../../lib/prisma.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { commentService } from "./comment.service.js";
import { WorkspaceRole, DocumentRole } from "../../generated/prisma/client.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../errors/app.error.js";

// Line and selection comments, replies and resolving against real PostgreSQL: the new columns,
// the self-relation (replies, cascade on delete), the resolver relation and the listings.
// Fixtures are scoped to this run's prefix; the steps below build on each other, in order.

const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const TEST_PREFIX = `integ-thread-${RUN_ID}-`;
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";
const ANCHOR = { start: "AQIDBAUGBwg=", end: "CQoLDA0ODxA=" };

let ownerId: string;
let commenterId: string;
let viewerId: string;
let workspaceId: string;
let docId: string;
let otherDocId: string;

async function cleanup(): Promise<void> {
  const docs = await prisma.document.findMany({
    where: { name: { startsWith: TEST_PREFIX } },
    select: { id: true },
  });
  const docIds = docs.map((doc) => doc.id);
  if (docIds.length > 0) {
    await prisma.comment.deleteMany({ where: { targetId: { in: docIds } } });
    await prisma.document.deleteMany({ where: { id: { in: docIds } } });
  }
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

async function makeUser(label: string): Promise<string> {
  const user = await prisma.user.create({
    data: {
      email: `${TEST_PREFIX}${label}@test.local`,
      name: `Thread Test ${label}`,
      passwordHash: PASSWORD_HASH,
    },
  });
  return user.id;
}

async function errorOf(operation: Promise<unknown>): Promise<Error> {
  try {
    await operation;
  } catch (error) {
    return error as Error;
  }
  throw new Error("Expected the operation to fail, but it succeeded");
}

const openThreads = (userId: string, targetId = docId) =>
  commentService.getOpenThreads(userId, { targetType: "DOCUMENT", targetId });

beforeAll(async () => {
  assertTestDatabaseSafety();
  await cleanup();

  ownerId = await makeUser("owner");
  commenterId = await makeUser("commenter");
  viewerId = await makeUser("viewer");

  const workspace = await prisma.workspace.create({ data: { name: `${TEST_PREFIX}ws` } });
  workspaceId = workspace.id;
  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId, userId: ownerId, role: WorkspaceRole.OWNER },
      { workspaceId, userId: commenterId, role: WorkspaceRole.VIEWER },
      { workspaceId, userId: viewerId, role: WorkspaceRole.VIEWER },
    ],
  });

  const doc = await prisma.document.create({
    data: { workspaceId, name: `${TEST_PREFIX}doc`, createdById: ownerId },
  });
  docId = doc.id;
  const otherDoc = await prisma.document.create({
    data: { workspaceId, name: `${TEST_PREFIX}other-doc`, createdById: ownerId },
  });
  otherDocId = otherDoc.id;

  // A workspace viewer allowed to comment on both documents
  await prisma.documentAccess.createMany({
    data: [
      { documentId: docId, userId: commenterId, role: DocumentRole.COMMENTER },
      { documentId: otherDocId, userId: commenterId, role: DocumentRole.COMMENTER },
    ],
  });
}, 60_000);

afterAll(async () => {
  await cleanup();
}, 60_000);

// The remote test database is slow per round trip; each step makes several.
describe("comment conversations (integration)", { timeout: 30_000 }, () => {
  let threadId: string;
  let replyId: string;

  it("a line comment keeps its anchor and quote, and opens a conversation", async () => {
    const created = await commentService.createComment(ownerId, {
      content: "Should this be bold?",
      targetType: "DOCUMENT",
      targetId: docId,
      anchor: ANCHOR,
      quote: "Quarterly results",
    });
    threadId = created.id;

    expect(created.anchor).toEqual(ANCHOR);
    expect(created.quote).toBe("Quarterly results");
    expect(created.parentId).toBeNull();
    expect(created.author).toEqual({
      id: ownerId,
      name: "Thread Test owner",
      email: `${TEST_PREFIX}owner@test.local`,
    });

    const open = await openThreads(viewerId);
    expect(open.hasMore).toBe(false);
    expect(open.threads.map((t) => t.id)).toEqual([threadId]);
    expect(open.threads[0]!.replies).toEqual([]);
  });

  it("replies nest under their conversation, oldest first", async () => {
    const first = await commentService.createComment(commenterId, {
      content: "Yes, I think so",
      targetType: "DOCUMENT",
      targetId: docId,
      parentId: threadId,
    });
    replyId = first.id;
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await commentService.createComment(ownerId, {
      content: "Done",
      targetType: "DOCUMENT",
      targetId: docId,
      parentId: threadId,
    });

    expect(first.parentId).toBe(threadId);
    expect(first.anchor).toBeNull();

    const open = await openThreads(ownerId);
    expect(open.threads).toHaveLength(1);
    expect(open.threads[0]!.replies.map((r) => r.id)).toEqual([first.id, second.id]);
    expect(open.threads[0]!.replies[0]!.author.id).toBe(commenterId);
  });

  it("refuses a reply to a reply, and a reply from another document", async () => {
    expect(
      await errorOf(
        commentService.createComment(ownerId, {
          content: "Nested",
          targetType: "DOCUMENT",
          targetId: docId,
          parentId: replyId,
        }),
      ),
    ).toBeInstanceOf(BadRequestError);

    const crossDocument = await errorOf(
      commentService.createComment(commenterId, {
        content: "Elsewhere",
        targetType: "DOCUMENT",
        targetId: otherDocId,
        parentId: threadId,
      }),
    );
    expect(crossDocument).toBeInstanceOf(NotFoundError);
    expect(crossDocument.message).toBe("Comment not found");
  });

  it("a viewer can read conversations but not reply or resolve", async () => {
    expect((await openThreads(viewerId)).threads).toHaveLength(1);
    expect(
      await errorOf(
        commentService.createComment(viewerId, {
          content: "Me too",
          targetType: "DOCUMENT",
          targetId: docId,
          parentId: threadId,
        }),
      ),
    ).toBeInstanceOf(ForbiddenError);
    expect(
      await errorOf(commentService.resolveComment(threadId, viewerId, { resolved: true })),
    ).toBeInstanceOf(ForbiddenError);
  });

  it("anyone who may comment resolves; it leaves the open list for the resolved list", async () => {
    const resolved = await commentService.resolveComment(threadId, commenterId, { resolved: true });

    expect(resolved.resolvedAt).toBeInstanceOf(Date);
    expect(resolved.resolvedBy?.id).toBe(commenterId);
    // Resolving is not an edit
    expect(resolved.editedAt).toBeNull();

    expect((await openThreads(ownerId)).threads).toEqual([]);
    const page = await commentService.getResolvedThreads(ownerId, {
      targetType: "DOCUMENT",
      targetId: docId,
      limit: 20,
    });
    expect(page.items.map((t) => t.id)).toEqual([threadId]);
    expect(page.items[0]!.replies).toHaveLength(2);

    // Asking again changes nothing (same time, same person)
    const again = await commentService.resolveComment(threadId, ownerId, { resolved: true });
    expect(again.resolvedAt).toEqual(resolved.resolvedAt);
    expect(again.resolvedBy?.id).toBe(commenterId);
  });

  it("refuses replies while resolved, and resolving a reply", async () => {
    const reply = await errorOf(
      commentService.createComment(ownerId, {
        content: "One more thing",
        targetType: "DOCUMENT",
        targetId: docId,
        parentId: threadId,
      }),
    );
    expect(reply).toBeInstanceOf(BadRequestError);
    expect(reply.message).toBe("Reopen the conversation to reply");

    expect(
      await errorOf(commentService.resolveComment(replyId, ownerId, { resolved: true })),
    ).toBeInstanceOf(BadRequestError);
  });

  it("reopening brings it back, without a resolver", async () => {
    const reopened = await commentService.resolveComment(threadId, ownerId, { resolved: false });

    expect(reopened.resolvedAt).toBeNull();
    expect(reopened.resolvedBy).toBeNull();
    expect((await openThreads(ownerId)).threads.map((t) => t.id)).toEqual([threadId]);
  });

  it("editing records editedAt", async () => {
    const edited = await commentService.updateComment(replyId, commenterId, {
      content: "Yes, definitely",
    });

    expect(edited.editedAt).toBeInstanceOf(Date);
    expect(edited.content).toBe("Yes, definitely");
  });

  it("deleting a conversation deletes its replies", async () => {
    await commentService.deleteComment(threadId, ownerId);

    expect(await prisma.comment.count({ where: { parentId: threadId } })).toBe(0);
    expect(await prisma.comment.count({ where: { targetId: docId } })).toBe(0);
    expect((await openThreads(ownerId)).threads).toEqual([]);
  });
});
