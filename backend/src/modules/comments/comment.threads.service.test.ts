import { describe, it, expect, vi, beforeEach } from "vitest";
import { CommentService } from "./comment.service.js";
import { commentRepository, MAX_REPLIES_PER_THREAD } from "./comment.repository.js";
import { documentRepository } from "../documents/document.repository.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";
import { commentReplyNotifier } from "./comment.reply-notifier.js";
import { prisma } from "../../lib/prisma.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../errors/app.error.js";
import { CommentTargetType, Prisma } from "../../generated/prisma/client.js";

// Line and selection comments, replies and resolving: the service's rules, with every
// dependency mocked. Persistence is covered by comment.threads.integration.test.ts.

const fakeTx = { __fakeTx: true };

vi.mock("../../lib/prisma.js", () => {
  const client = { $transaction: vi.fn() };
  return { prisma: client, default: client };
});

vi.mock("./comment.repository.js", () => ({
  MAX_REPLIES_PER_THREAD: 200,
  commentRepository: {
    create: vi.fn(),
    findById: vi.fn(),
    findByIdWithPeople: vi.fn(),
    countReplies: vi.fn(),
    setResolved: vi.fn(),
    findOpenThreads: vi.fn(),
    findResolvedThreadsPage: vi.fn(),
  },
}));

vi.mock("../documents/document.repository.js", () => ({
  documentRepository: {
    findByIdForMember: vi.fn(),
    lockByIdForMemberForKeyShare: vi.fn(),
  },
}));

vi.mock("../document-access/document-access.service.js", () => ({
  documentAccessService: { resolveDocumentAccess: vi.fn() },
}));

vi.mock("../collaboration/collab.hooks.js", () => ({
  collaborationHooks: { commentChanged: vi.fn() },
}));

vi.mock("../activity/activity.recorder.js", () => ({
  activityRecorder: { record: vi.fn() },
}));

vi.mock("./comment.reply-notifier.js", () => ({
  commentReplyNotifier: { createInTransaction: vi.fn(), emit: vi.fn() },
}));

const repo = vi.mocked(commentRepository);
const docRepo = vi.mocked(documentRepository);
const accessService = vi.mocked(documentAccessService);
const hooks = vi.mocked(collaborationHooks);
const notifier = vi.mocked(commentReplyNotifier);
const mockTransaction = vi.mocked(prisma.$transaction) as unknown as ReturnType<typeof vi.fn>;

const WORKSPACE_ID = "ws-1";
const DOCUMENT_ID = "doc-1";
const OTHER_DOCUMENT_ID = "doc-2";
const AUTHOR_ID = "user-author";
const OTHER_ID = "user-other";
const THREAD_ID = "c-thread";
const NOW = new Date("2026-01-01T00:00:00Z");
const ANCHOR = { start: "AQID", end: "BAUG" };

const person = (id: string) => ({ id, name: `Name ${id}`, email: `${id}@example.com` });

function record(overrides: Record<string, unknown> = {}) {
  return {
    id: THREAD_ID,
    content: "Comment",
    authorId: AUTHOR_ID,
    author: person(AUTHOR_ID),
    targetType: CommentTargetType.DOCUMENT,
    targetId: DOCUMENT_ID,
    anchor: null,
    quote: null,
    parentId: null,
    resolvedAt: null,
    resolvedById: null,
    resolvedBy: null,
    editedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function access(canComment: boolean, canRead = true) {
  return { canComment, canRead } as Awaited<
    ReturnType<typeof documentAccessService.resolveDocumentAccess>
  >;
}

/** Lookup, lock and authorization for creating a comment as `userId`. */
function arrangeCreate(canComment = true) {
  docRepo.lockByIdForMemberForKeyShare.mockResolvedValueOnce({
    id: DOCUMENT_ID,
    workspaceId: WORKSPACE_ID,
  } as never);
  accessService.resolveDocumentAccess.mockResolvedValueOnce(access(canComment));
}

/** Lookup and authorization for acting on an existing comment. */
function arrangeExisting(existing: ReturnType<typeof record>, canComment = true) {
  repo.findById.mockResolvedValueOnce(existing as never);
  docRepo.findByIdForMember.mockResolvedValueOnce({
    id: DOCUMENT_ID,
    workspaceId: WORKSPACE_ID,
  } as never);
  accessService.resolveDocumentAccess.mockResolvedValueOnce(access(canComment));
}

let service: CommentService;

beforeEach(() => {
  vi.resetAllMocks();
  mockTransaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
    callback(fakeTx),
  );
  notifier.createInTransaction.mockResolvedValue([]);
  service = new CommentService();
});

describe("creating a line or selection comment", () => {
  it("stores the anchor and quote and returns them", async () => {
    arrangeCreate();
    repo.create.mockResolvedValueOnce(record({ anchor: ANCHOR, quote: "the line" }) as never);

    const result = await service.createComment(AUTHOR_ID, {
      content: "Comment",
      targetType: "DOCUMENT",
      targetId: DOCUMENT_ID,
      anchor: ANCHOR,
      quote: "the line",
    });

    expect(repo.create).toHaveBeenCalledWith(
      {
        content: "Comment",
        authorId: AUTHOR_ID,
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
        anchor: ANCHOR,
        quote: "the line",
      },
      fakeTx,
    );
    expect(result.anchor).toEqual(ANCHOR);
    expect(result.quote).toBe("the line");
    expect(result.parentId).toBeNull();
  });
});

describe("replying", () => {
  const reply = {
    content: "Agreed",
    targetType: "DOCUMENT" as const,
    targetId: DOCUMENT_ID,
    parentId: THREAD_ID,
  };

  it("joins an open conversation on the same document, inside the transaction", async () => {
    arrangeCreate();
    repo.findById.mockResolvedValueOnce(record() as never);
    repo.countReplies.mockResolvedValueOnce(3);
    repo.create.mockResolvedValueOnce(record({ id: "c-reply", parentId: THREAD_ID }) as never);

    const result = await service.createComment(OTHER_ID, reply);

    expect(repo.findById).toHaveBeenCalledWith(THREAD_ID, fakeTx);
    expect(repo.countReplies).toHaveBeenCalledWith(THREAD_ID, fakeTx);
    expect(repo.create).toHaveBeenCalledWith(
      {
        content: "Agreed",
        authorId: OTHER_ID,
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
        parentId: THREAD_ID,
      },
      fakeTx,
    );
    expect(result.parentId).toBe(THREAD_ID);
    expect(hooks.commentChanged).toHaveBeenCalledWith(DOCUMENT_ID, {
      type: "created",
      comment: result,
    });
  });

  it("notifies the conversation inside the transaction, then delivers after the commit", async () => {
    arrangeCreate();
    repo.findById.mockResolvedValueOnce(record() as never);
    repo.countReplies.mockResolvedValueOnce(0);
    repo.create.mockResolvedValueOnce(record({ id: "c-reply", parentId: THREAD_ID }) as never);
    const created = [{ id: "n-1" }];
    notifier.createInTransaction.mockResolvedValueOnce(created as never);

    await service.createComment(OTHER_ID, reply);

    expect(notifier.createInTransaction).toHaveBeenCalledWith(fakeTx, {
      threadId: THREAD_ID,
      commentId: "c-reply",
      authorId: OTHER_ID,
      documentId: DOCUMENT_ID,
      workspaceId: WORKSPACE_ID,
      content: "Agreed",
    });
    expect(notifier.emit).toHaveBeenCalledWith(created);
    // Created after the reply's insert; delivered once the transaction has returned
    expect(repo.create.mock.invocationCallOrder[0]!).toBeLessThan(
      notifier.createInTransaction.mock.invocationCallOrder[0]!,
    );
    expect(mockTransaction.mock.invocationCallOrder[0]!).toBeLessThan(
      notifier.emit.mock.invocationCallOrder[0]!,
    );
  });

  it("a new conversation (not a reply) notifies no one", async () => {
    arrangeCreate();
    repo.create.mockResolvedValueOnce(record() as never);

    await service.createComment(OTHER_ID, { content: "New", targetType: "DOCUMENT", targetId: DOCUMENT_ID });

    expect(notifier.createInTransaction).not.toHaveBeenCalled();
    expect(notifier.emit).toHaveBeenCalledWith([]);
  });

  it("a failed reply delivers nothing", async () => {
    arrangeCreate();
    repo.findById.mockResolvedValueOnce(null);

    await expect(service.createComment(OTHER_ID, reply)).rejects.toThrow(NotFoundError);

    expect(notifier.createInTransaction).not.toHaveBeenCalled();
    expect(notifier.emit).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", null],
    ["on another document", record({ targetId: OTHER_DOCUMENT_ID })],
  ])("reports a conversation that is %s as Comment not found", async (_label, parent) => {
    arrangeCreate();
    repo.findById.mockResolvedValueOnce(parent as never);

    await expect(service.createComment(OTHER_ID, reply)).rejects.toThrow(
      new NotFoundError("Comment not found"),
    );
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("refuses a reply to a reply", async () => {
    arrangeCreate();
    repo.findById.mockResolvedValueOnce(record({ parentId: "c-other" }) as never);

    await expect(service.createComment(OTHER_ID, reply)).rejects.toThrow(
      new BadRequestError("You can only reply to a conversation, not to a reply"),
    );
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("refuses a reply to a resolved conversation", async () => {
    arrangeCreate();
    repo.findById.mockResolvedValueOnce(record({ resolvedAt: NOW }) as never);

    await expect(service.createComment(OTHER_ID, reply)).rejects.toThrow(
      new BadRequestError("Reopen the conversation to reply"),
    );
  });

  it(`refuses a reply past ${MAX_REPLIES_PER_THREAD} replies`, async () => {
    arrangeCreate();
    repo.findById.mockResolvedValueOnce(record() as never);
    repo.countReplies.mockResolvedValueOnce(MAX_REPLIES_PER_THREAD);

    await expect(service.createComment(OTHER_ID, reply)).rejects.toThrow(BadRequestError);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("checks comment permission before looking at the conversation", async () => {
    arrangeCreate(false);

    await expect(service.createComment(OTHER_ID, reply)).rejects.toThrow(ForbiddenError);
    expect(repo.findById).not.toHaveBeenCalled();
  });

  it("reports the conversation vanishing before the insert (parent FK) as Comment not found", async () => {
    arrangeCreate();
    repo.findById.mockResolvedValueOnce(record() as never);
    repo.countReplies.mockResolvedValueOnce(0);
    repo.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("Foreign key constraint violated", {
        code: "P2003",
        clientVersion: "7.10.0",
      }),
    );

    await expect(service.createComment(OTHER_ID, reply)).rejects.toThrow(
      new NotFoundError("Comment not found"),
    );
  });
});

describe("resolving and reopening", () => {
  it("lets anyone who may comment resolve, recording who did", async () => {
    arrangeExisting(record());
    const resolved = record({
      resolvedAt: NOW,
      resolvedById: OTHER_ID,
      resolvedBy: person(OTHER_ID),
    });
    repo.setResolved.mockResolvedValueOnce(resolved as never);

    const result = await service.resolveComment(THREAD_ID, OTHER_ID, { resolved: true });

    expect(repo.setResolved).toHaveBeenCalledWith(THREAD_ID, OTHER_ID);
    expect(result.resolvedBy).toEqual(person(OTHER_ID));
    expect(hooks.commentChanged).toHaveBeenCalledWith(DOCUMENT_ID, {
      type: "updated",
      comment: result,
    });
  });

  it("reopens", async () => {
    arrangeExisting(record({ resolvedAt: NOW, resolvedById: OTHER_ID }));
    repo.setResolved.mockResolvedValueOnce(record() as never);

    const result = await service.resolveComment(THREAD_ID, AUTHOR_ID, { resolved: false });

    expect(repo.setResolved).toHaveBeenCalledWith(THREAD_ID, null);
    expect(result.resolvedAt).toBeNull();
  });

  it("changes nothing when it is already in the asked state", async () => {
    const existing = record({ resolvedAt: NOW, resolvedById: OTHER_ID });
    arrangeExisting(existing);
    repo.findByIdWithPeople.mockResolvedValueOnce(existing as never);

    await service.resolveComment(THREAD_ID, AUTHOR_ID, { resolved: true });

    expect(repo.setResolved).not.toHaveBeenCalled();
    expect(hooks.commentChanged).not.toHaveBeenCalled();
  });

  it("refuses a reply", async () => {
    arrangeExisting(record({ parentId: "c-first" }));

    await expect(
      service.resolveComment(THREAD_ID, AUTHOR_ID, { resolved: true }),
    ).rejects.toThrow(new BadRequestError("Only a conversation can be resolved, not a reply"));
  });

  it("refuses someone who may only read", async () => {
    arrangeExisting(record(), false);

    await expect(
      service.resolveComment(THREAD_ID, OTHER_ID, { resolved: true }),
    ).rejects.toThrow(ForbiddenError);
    expect(repo.setResolved).not.toHaveBeenCalled();
  });

  it("reports a missing comment, or one outside the caller's workspaces, as Comment not found", async () => {
    repo.findById.mockResolvedValueOnce(null);
    await expect(
      service.resolveComment("missing", AUTHOR_ID, { resolved: true }),
    ).rejects.toThrow(new NotFoundError("Comment not found"));

    repo.findById.mockResolvedValueOnce(record() as never);
    docRepo.findByIdForMember.mockResolvedValueOnce(null);
    await expect(
      service.resolveComment(THREAD_ID, OTHER_ID, { resolved: true }),
    ).rejects.toThrow(new NotFoundError("Comment not found"));
  });
});

describe("listing conversations", () => {
  function allowRead(canRead = true) {
    docRepo.findByIdForMember.mockResolvedValueOnce({
      id: DOCUMENT_ID,
      workspaceId: WORKSPACE_ID,
    } as never);
    accessService.resolveDocumentAccess.mockResolvedValueOnce(access(false, canRead));
  }

  it("open: every conversation with its replies nested", async () => {
    allowRead();
    const reply = record({ id: "c-reply", parentId: THREAD_ID, authorId: OTHER_ID, author: person(OTHER_ID) });
    repo.findOpenThreads.mockResolvedValueOnce({
      items: [{ ...record({ anchor: ANCHOR, quote: "q" }), replies: [reply] }] as never,
      hasMore: false,
    });

    const result = await service.getOpenThreads(AUTHOR_ID, {
      targetType: "DOCUMENT",
      targetId: DOCUMENT_ID,
    });

    expect(result.hasMore).toBe(false);
    expect(result.threads).toHaveLength(1);
    expect(result.threads[0]!.anchor).toEqual(ANCHOR);
    expect(result.threads[0]!.replies.map((r) => r.id)).toEqual(["c-reply"]);
    expect(result.threads[0]!.replies[0]!.author).toEqual(person(OTHER_ID));
  });

  it("open: a viewer may read them; a member without read access may not", async () => {
    allowRead(false);

    await expect(
      service.getOpenThreads(AUTHOR_ID, { targetType: "DOCUMENT", targetId: DOCUMENT_ID }),
    ).rejects.toThrow(ForbiddenError);
    expect(repo.findOpenThreads).not.toHaveBeenCalled();
  });

  it("open: a document outside the caller's workspaces is not found", async () => {
    docRepo.findByIdForMember.mockResolvedValueOnce(null);

    await expect(
      service.getOpenThreads(AUTHOR_ID, { targetType: "DOCUMENT", targetId: DOCUMENT_ID }),
    ).rejects.toThrow(new NotFoundError("Document not found"));
  });

  it("resolved: paged, passing limit through and encoding the next cursor", async () => {
    allowRead();
    repo.findResolvedThreadsPage.mockResolvedValueOnce({
      items: [{ ...record({ resolvedAt: NOW }), replies: [] }] as never,
      hasMore: true,
      nextCursor: { createdAt: NOW, id: "00000000-0000-4000-8000-000000000001" },
    });

    const result = await service.getResolvedThreads(AUTHOR_ID, {
      targetType: "DOCUMENT",
      targetId: DOCUMENT_ID,
      limit: 5,
    });

    expect(repo.findResolvedThreadsPage).toHaveBeenCalledWith("DOCUMENT", DOCUMENT_ID, {
      limit: 5,
      cursor: null,
    });
    expect(result.hasMore).toBe(true);
    expect(typeof result.nextCursor).toBe("string");
    expect(result.items[0]!.replies).toEqual([]);
  });
});
