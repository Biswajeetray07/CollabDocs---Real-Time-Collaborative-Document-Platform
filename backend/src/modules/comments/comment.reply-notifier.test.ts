import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  CommentReplyNotifier,
  MAX_REPLY_NOTIFICATION_RECIPIENTS,
  replyExcerpt,
} from "./comment.reply-notifier.js";

// Who a reply notifies and what they are told. The notification service and emitter are
// injected fakes; the query shape is pinned here, its real behaviour in
// comment.reply-notifications.integration.test.ts.

const THREAD_ID = "00000000-0000-4000-8000-000000000101";
const REPLY_ID = "00000000-0000-4000-8000-000000000102";
const DOCUMENT_ID = "00000000-0000-4000-8000-000000000103";
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000104";
const REPLIER = "00000000-0000-4000-8000-0000000000a1";
const STARTER = "00000000-0000-4000-8000-0000000000a2";
const EARLIER = "00000000-0000-4000-8000-0000000000a3";

const createNotifications = vi.fn();
const emitNotificationsCreated = vi.fn();
const notifier = new CommentReplyNotifier({ createNotifications }, { emitNotificationsCreated });

function makeTx(authorIds: string[], document: unknown = { name: "Q3 plan", workspace: { name: "Design" } }) {
  return {
    comment: { findMany: vi.fn().mockResolvedValue(authorIds.map((authorId) => ({ authorId }))) },
    document: { findUnique: vi.fn().mockResolvedValue(document) },
  };
}

const reply = {
  threadId: THREAD_ID,
  commentId: REPLY_ID,
  authorId: REPLIER,
  documentId: DOCUMENT_ID,
  workspaceId: WORKSPACE_ID,
  content: "Agreed, let's ship it",
};

beforeEach(() => {
  vi.resetAllMocks();
  createNotifications.mockImplementation(async (_tx, inputs: unknown[]) =>
    inputs.map((_, index) => ({ id: `n-${index}` })),
  );
});

describe("CommentReplyNotifier.createInTransaction", () => {
  it("asks for the conversation's other authors who are still workspace members, earliest first", async () => {
    const tx = makeTx([STARTER]);

    await notifier.createInTransaction(tx as never, reply);

    expect(tx.comment.findMany).toHaveBeenCalledWith({
      where: {
        OR: [{ id: THREAD_ID }, { parentId: THREAD_ID }],
        authorId: { not: REPLIER },
        author: { workspaceMemberships: { some: { workspaceId: WORKSPACE_ID } } },
      },
      orderBy: { createdAt: "asc" },
      select: { authorId: true },
    });
  });

  it("notifies each participant once, with name snapshots and the reply's excerpt", async () => {
    const tx = makeTx([STARTER, EARLIER, STARTER, EARLIER]);

    const records = await notifier.createInTransaction(tx as never, reply);

    expect(records).toHaveLength(2);
    const [passedTx, inputs] = createNotifications.mock.calls[0]!;
    expect(passedTx).toBe(tx);
    expect(inputs).toEqual(
      [STARTER, EARLIER].map((recipientId) => ({
        eventType: "COMMENT_REPLIED",
        recipientId,
        actorId: REPLIER,
        workspaceId: WORKSPACE_ID,
        documentId: DOCUMENT_ID,
        data: {
          documentTitle: "Q3 plan",
          workspaceName: "Design",
          threadId: THREAD_ID,
          commentId: REPLY_ID,
          excerpt: "Agreed, let's ship it",
        },
      })),
    );
  });

  it(`notifies at most ${MAX_REPLY_NOTIFICATION_RECIPIENTS} people`, async () => {
    const many = Array.from(
      { length: MAX_REPLY_NOTIFICATION_RECIPIENTS + 10 },
      (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    );

    await notifier.createInTransaction(makeTx(many) as never, reply);

    expect(createNotifications.mock.calls[0]![1]).toHaveLength(MAX_REPLY_NOTIFICATION_RECIPIENTS);
  });

  it("creates nothing (and reads no names) when no one else is in the conversation", async () => {
    const tx = makeTx([]);

    expect(await notifier.createInTransaction(tx as never, reply)).toEqual([]);
    expect(tx.document.findUnique).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it("creates nothing when the document is gone", async () => {
    const tx = makeTx([STARTER], null);

    expect(await notifier.createInTransaction(tx as never, reply)).toEqual([]);
    expect(createNotifications).not.toHaveBeenCalled();
  });
});

describe("CommentReplyNotifier.emit", () => {
  it("delivers created notifications", () => {
    const records = [{ id: "n-1" }];

    notifier.emit(records as never);

    expect(emitNotificationsCreated).toHaveBeenCalledWith(records);
  });

  it("does nothing for an empty list", () => {
    notifier.emit([]);

    expect(emitNotificationsCreated).not.toHaveBeenCalled();
  });
});

describe("replyExcerpt", () => {
  it("collapses whitespace and trims", () => {
    expect(replyExcerpt("  Looks\n\n good   to me  ")).toBe("Looks good to me");
  });

  it("cuts long replies at 140 characters with an ellipsis", () => {
    const excerpt = replyExcerpt("x".repeat(500));

    expect(excerpt).toBe(`${"x".repeat(140)}…`);
  });
});
