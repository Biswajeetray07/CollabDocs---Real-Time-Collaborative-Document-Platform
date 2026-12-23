import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../../lib/prisma.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { commentService } from "./comment.service.js";
import { notificationService } from "../notifications/notification.service.js";
import { WorkspaceRole, DocumentRole, NotificationEventType } from "../../generated/prisma/client.js";

// COMMENT_REPLIED against real PostgreSQL: a reply notifies everyone already in the
// conversation except the replier, once each, only while they are still workspace members,
// and the inbox maps the stored record. The steps build on each other, in order.

const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const TEST_PREFIX = `integ-replynotif-${RUN_ID}-`;
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

let ownerId: string;
let aliceId: string;
let bobId: string;
let leaverId: string;
let workspaceId: string;
let docId: string;
let threadId: string;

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
  // Notifications go with their recipients (cascade)
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

async function makeUser(label: string): Promise<string> {
  const user = await prisma.user.create({
    data: {
      email: `${TEST_PREFIX}${label}@test.local`,
      name: `Reply ${label}`,
      passwordHash: PASSWORD_HASH,
    },
  });
  return user.id;
}

/** COMMENT_REPLIED notifications `userId` has for this run's document. */
function replyNotificationsFor(userId: string) {
  return prisma.notification.count({
    where: { recipientId: userId, documentId: docId, eventType: NotificationEventType.COMMENT_REPLIED },
  });
}

async function counts() {
  return {
    owner: await replyNotificationsFor(ownerId),
    alice: await replyNotificationsFor(aliceId),
    bob: await replyNotificationsFor(bobId),
    leaver: await replyNotificationsFor(leaverId),
  };
}

const replyAs = (userId: string, content: string) =>
  commentService.createComment(userId, {
    content,
    targetType: "DOCUMENT",
    targetId: docId,
    parentId: threadId,
  });

beforeAll(async () => {
  assertTestDatabaseSafety();
  await cleanup();

  ownerId = await makeUser("owner");
  aliceId = await makeUser("alice");
  bobId = await makeUser("bob");
  leaverId = await makeUser("leaver");

  const workspace = await prisma.workspace.create({ data: { name: `${TEST_PREFIX}ws` } });
  workspaceId = workspace.id;
  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId, userId: ownerId, role: WorkspaceRole.OWNER },
      { workspaceId, userId: aliceId, role: WorkspaceRole.EDITOR },
      { workspaceId, userId: bobId, role: WorkspaceRole.EDITOR },
      { workspaceId, userId: leaverId, role: WorkspaceRole.VIEWER },
    ],
  });

  const doc = await prisma.document.create({
    data: { workspaceId, name: `${TEST_PREFIX}doc`, createdById: ownerId },
  });
  docId = doc.id;
  await prisma.documentAccess.create({
    data: { documentId: docId, userId: leaverId, role: DocumentRole.COMMENTER },
  });
}, 60_000);

afterAll(async () => {
  await cleanup();
}, 60_000);

describe("reply notifications (integration)", { timeout: 30_000 }, () => {
  it("starting a conversation notifies no one", async () => {
    const thread = await commentService.createComment(ownerId, {
      content: "Is this number right?",
      targetType: "DOCUMENT",
      targetId: docId,
    });
    threadId = thread.id;

    expect(await counts()).toEqual({ owner: 0, alice: 0, bob: 0, leaver: 0 });
  });

  it("the first reply notifies whoever started the conversation, not the replier", async () => {
    await replyAs(aliceId, "Checking now");

    expect(await counts()).toEqual({ owner: 1, alice: 0, bob: 0, leaver: 0 });
  });

  it("a later reply notifies everyone already in it, once each", async () => {
    await replyAs(bobId, "It's from the Q2 report");

    expect(await counts()).toEqual({ owner: 2, alice: 1, bob: 0, leaver: 0 });
  });

  it("someone who left the workspace is no longer notified", async () => {
    await replyAs(leaverId, "I can confirm");
    expect(await counts()).toEqual({ owner: 3, alice: 2, bob: 1, leaver: 0 });

    await prisma.workspaceMembership.deleteMany({ where: { workspaceId, userId: leaverId } });
    await replyAs(ownerId, "Thanks, all fixed");

    expect(await counts()).toEqual({ owner: 3, alice: 3, bob: 2, leaver: 0 });
  });

  it("the inbox shows the reply with its document, thread and excerpt", async () => {
    const inbox = await notificationService.listNotifications(aliceId, { limit: 1 });
    const latest = inbox.items[0]!;

    expect(latest).toMatchObject({
      eventType: "COMMENT_REPLIED",
      actor: { id: ownerId, name: "Reply owner" },
      resources: {
        workspaceId,
        documentId: docId,
        documentTitle: `${TEST_PREFIX}doc`,
        workspaceName: `${TEST_PREFIX}ws`,
      },
      metadata: { threadId, excerpt: "Thanks, all fixed" },
      readAt: null,
    });
  });
});
