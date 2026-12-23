import { logger } from "../../lib/logger.js";

/**
 * Post-commit notifications from other modules to the live collaboration sessions.
 *
 * Registration pattern: services (documents, folders, workspaces, memberships, document access,
 * versions, comments) call `collaborationHooks.*` after their transaction commits (versions also
 * call `flushDocument` before reading the content). The session manager
 * registers itself as the target at startup (src/socket-handlers.ts). Until then — and in unit
 * tests that never import the socket wiring — every hook is a no-op, so services do not depend
 * on Socket.IO or on the collaboration module's state, and no import cycle is created.
 *
 * Every hook is best-effort and never throws to the caller: the database change has already
 * committed, and a failed real-time update must not fail the HTTP request.
 */
export interface CollaborationHooks {
  /** Documents were deleted (document, folder subtree): close their sessions. */
  documentsDeleted(documentIds: readonly string[]): void;
  /** A workspace was deleted: close every session of its documents. */
  workspaceDeleted(workspaceId: string): void;
  /** A user's membership ended (removed, left): evict their sockets from the workspace's sessions. */
  membershipRevoked(workspaceId: string, userId: string): void;
  /** A user's role or a document override changed: re-evaluate their edit permission. */
  memberAccessChanged(workspaceId: string, userId: string): void;
  /** Content was replaced outside the session (version restore): drop the live state. */
  documentContentReset(documentId: string): void;
  /** A comment on the document was created, edited or deleted: tell everyone who has it open. */
  commentChanged(documentId: string, event: CommentRealtimeEvent): void;
  /** A PRD's owner, date, review request or approval changed: tell everyone who has it open. */
  prdChanged(documentId: string): void;
  /** A blog post's summary or tags changed: tell everyone who has it open. */
  blogChanged(documentId: string): void;
  /** A research paper's format, authors or keywords changed: tell everyone who has it open. */
  paperChanged(documentId: string): void;
  /** A resume's name, contact details or design changed: tell everyone who has it open. */
  resumeChanged(documentId: string): void;
  /**
   * Writes the live session's unsaved edits now (before a version is created or restored).
   * Resolves when done; resolves immediately when there is no session. Never rejects.
   */
  flushDocument(documentId: string): Promise<void>;
}

/** Comment payloads are the same public CommentDTO the REST API returns. */
export type CommentRealtimeEvent =
  | { type: "created" | "updated"; comment: unknown }
  | { type: "deleted"; commentId: string };

let target: CollaborationHooks | null = null;

/**
 * Installs the hook target (the session manager). Returns a function that removes it again,
 * if it is still the installed one (used by tests).
 */
export function registerCollaborationHooks(hooks: CollaborationHooks): () => void {
  target = hooks;
  return () => {
    if (target === hooks) {
      target = null;
    }
  };
}

type SyncHookName = Exclude<keyof CollaborationHooks, "flushDocument">;

function dispatch<K extends SyncHookName>(
  name: K,
  ...args: Parameters<CollaborationHooks[K]>
): void {
  const current = target;
  if (!current) {
    return;
  }
  try {
    // apply: the target is a class instance, so its methods need `this`
    (current[name] as (...hookArgs: Parameters<CollaborationHooks[K]>) => void).apply(
      current,
      args,
    );
  } catch (err) {
    logger.error({ err, hook: name }, "Collaboration hook failed");
  }
}

export const collaborationHooks: CollaborationHooks = {
  documentsDeleted: (documentIds) => dispatch("documentsDeleted", documentIds),
  workspaceDeleted: (workspaceId) => dispatch("workspaceDeleted", workspaceId),
  membershipRevoked: (workspaceId, userId) => dispatch("membershipRevoked", workspaceId, userId),
  memberAccessChanged: (workspaceId, userId) =>
    dispatch("memberAccessChanged", workspaceId, userId),
  documentContentReset: (documentId) => dispatch("documentContentReset", documentId),
  commentChanged: (documentId, event) => dispatch("commentChanged", documentId, event),
  prdChanged: (documentId) => dispatch("prdChanged", documentId),
  blogChanged: (documentId) => dispatch("blogChanged", documentId),
  paperChanged: (documentId) => dispatch("paperChanged", documentId),
  resumeChanged: (documentId) => dispatch("resumeChanged", documentId),
  flushDocument: async (documentId) => {
    const current = target;
    if (!current) {
      return;
    }
    try {
      await current.flushDocument(documentId);
    } catch (err) {
      logger.error({ err, hook: "flushDocument", documentId }, "Collaboration hook failed");
    }
  },
};
