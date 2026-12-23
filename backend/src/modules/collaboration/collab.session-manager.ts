import * as Y from "yjs";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import { logger } from "../../lib/logger.js";
import {
  AwarenessDecodeError,
  decodeAwarenessUpdate,
  encodeAwarenessEntries,
  type AwarenessEntry,
} from "./awareness-codec.js";
import { NotFoundError } from "../../errors/app.error.js";
import { documentRepository } from "../documents/document.repository.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import {
  collaborationRepository,
  type CollaborationRepository,
} from "./collab.repository.js";
import type { CollaborationHooks, CommentRealtimeEvent } from "./collab.hooks.js";
import { hasProseMirrorContent, yDocToProseMirrorJson } from "./yjs-prosemirror.js";
import { documentVersionService } from "../document-versions/document-version.service.js";

// ─── Public types ────────────────────────────────────────────────────────────

/**
 * One connected client (a Socket.IO socket) as the session manager sees it. The socket
 * handler adapts the real socket; tests pass plain objects.
 */
export interface CollaborationClient {
  /** Socket ID: unique per connection. */
  readonly id: string;
  /** Authenticated user (from socket auth, never from a payload). */
  readonly userId: string;
  /** The user's name, shown to others in presence (from the database, never from a payload). */
  readonly displayName: string;
  isConnected(): boolean;
  send(event: CollaborationServerEvent, payload: unknown): void;
}

/**
 * Server → client events:
 * - doc:update  { documentId, update }      a change made by another client (binary Yjs update)
 * - doc:access  { documentId, canEdit }     the user's edit permission changed
 * - doc:closed  { documentId, reason }      the client was removed from the session; see below
 * - doc:seed    { documentId, content }     this client must now build the document (see join)
 * - awareness:update { documentId, update }  presence changes (y-protocols awareness update):
 *                                            cursors, selections, who joined or left
 * - comment:created  { documentId, comment }    a comment was added (REST); same shape as the API
 * - comment:updated  { documentId, comment }    a comment was edited
 * - comment:deleted  { documentId, commentId }  a comment was deleted
 *   Comment events reach every member, including the author's own connections: clients
 *   de-duplicate by comment ID.
 * - prd:changed  { documentId }  a PRD's owner, date or approval changed: reload them over HTTP
 * - blog:changed { documentId }  a blog post's summary or tags changed: reload them over HTTP
 * - paper:changed { documentId } a paper's format, authors or keywords changed: the same
 * - resume:changed { documentId } a resume's name, contact details or design changed: the same
 */
export type CollaborationServerEvent =
  | "doc:update"
  | "doc:access"
  | "doc:closed"
  | "doc:seed"
  | "awareness:update"
  | "comment:created"
  | "comment:updated"
  | "comment:deleted"
  | "prd:changed"
  | "blog:changed"
  | "paper:changed"
  | "resume:changed";

/**
 * - DELETED: the document no longer exists.
 * - ACCESS_REVOKED: the user lost access (membership ended).
 * - RESET: the stored content was replaced (version restore, concurrent write) or the client
 *   sent an invalid update. Discard the local document and join again.
 */
export type SessionCloseReason = "DELETED" | "ACCESS_REVOKED" | "RESET";

export interface DocJoinResult {
  documentId: string;
  canEdit: boolean;
  /** Yjs update with everything the client is missing (relative to its state vector). */
  update: Uint8Array;
  /** The server's state vector: the client sends back Y.encodeStateAsUpdate(doc, stateVector). */
  stateVector: Uint8Array;
  /**
   * Everyone's current presence (y-protocols awareness update): apply it with
   * applyAwarenessUpdate so the cursors of people already in the document appear at once.
   */
  awareness: Uint8Array;
  /**
   * Present for exactly one editor when the document has stored content but was never edited
   * live: that client loads this ProseMirror JSON into its editor, which produces the first
   * Yjs update. Versions and restores store JSON only, so the editor (which knows the schema)
   * builds the Yjs document, never the server.
   */
  seed?: unknown;
  /**
   * True for every other client while the document is waiting for its seed. Display `content`
   * read-only; the first doc:update received means the document is ready. If the seeding client
   * leaves first, another editor receives doc:seed.
   */
  awaitingSeed?: boolean;
  content?: unknown;
}

export type JoinOutcome =
  | { status: "JOINED"; data: DocJoinResult }
  | {
      status:
        | "NOT_FOUND"
        | "LIMIT_EXCEEDED"
        | "DISCONNECTED"
        | "UNAVAILABLE"
        | "INVALID_STATE_VECTOR";
    };

export type UpdateOutcome =
  | { status: "APPLIED" }
  | {
      status:
        | "NOT_JOINED"
        | "FORBIDDEN"
        | "SEED_PENDING"
        | "DOCUMENT_TOO_LARGE"
        | "INVALID_UPDATE"
        | "UNAVAILABLE";
    };

export type AwarenessOutcome =
  | { status: "APPLIED" }
  | { status: "NOT_JOINED" | "FORBIDDEN" | "LIMIT_EXCEEDED" | "INVALID_UPDATE" };

/** The user's access to a document, or null if they may not see it (or it does not exist). */
export type ResolveCollaborationAccess = (
  documentId: string,
  userId: string,
) => Promise<{ workspaceId: string; canEdit: boolean } | null>;

/**
 * Default access check, identical to the REST content endpoints: membership-scoped document
 * lookup (SEC-08), then the central resolver. Every member can read; canEdit follows the
 * workspace role and document overrides.
 */
export const resolveCollaborationAccess: ResolveCollaborationAccess = async (
  documentId,
  userId,
) => {
  const document = await documentRepository.findByIdForMember(documentId, userId);
  if (!document) {
    return null;
  }
  try {
    const access = await documentAccessService.resolveDocumentAccess(
      document.workspaceId,
      documentId,
      userId,
    );
    return access.canRead ? { workspaceId: document.workspaceId, canEdit: access.canEdit } : null;
  } catch (err) {
    if (err instanceof NotFoundError) {
      return null;
    }
    throw err;
  }
};

/** Keeps the content as the document's automatic version (replacing the previous one). */
export type CreateAutoVersion = (documentId: string, content: unknown) => Promise<unknown>;

export interface CollaborationSessionManagerOptions {
  repository?: Pick<CollaborationRepository, "loadDocumentState" | "persistState">;
  resolveAccess?: ResolveCollaborationAccess;
  createAutoVersion?: CreateAutoVersion;
  /**
   * An edit made after this long without edits first keeps the content as it was before it
   * (the automatic version). One per editing session, never one per keystroke or save.
   */
  autoVersionIdleMs?: number;
  /** Persist this long after the last edit... */
  persistDebounceMs?: number;
  /** ...but at least this often while edits keep coming. */
  persistMaxWaitMs?: number;
  /** Retry delay after a failed persist. */
  persistRetryMs?: number;
  /** Keep an idle session (no members) in memory this long, for quick reconnects. */
  unloadDelayMs?: number;
  maxDocumentsPerClient?: number;
  /** Encoded Yjs state above this size refuses further edits (the state is still saved). */
  maxStateBytes?: number;
  /** Presence entries one connection may own (one per editor instance; a few for remounts). */
  maxAwarenessClientsPerMember?: number;
  /** Presence not renewed for this long is removed (clients renew every 15s). */
  presenceTimeoutMs?: number;
  now?: () => number;
}

export const DEFAULT_PERSIST_DEBOUNCE_MS = 2_000;
export const DEFAULT_PERSIST_MAX_WAIT_MS = 10_000;
export const DEFAULT_PERSIST_RETRY_MS = 5_000;
export const DEFAULT_UNLOAD_DELAY_MS = 30_000;
export const DEFAULT_MAX_DOCUMENTS_PER_CLIENT = 10;
export const DEFAULT_MAX_STATE_BYTES = 2 * 1024 * 1024;
export const DEFAULT_MAX_AWARENESS_CLIENTS_PER_MEMBER = 4;
export const DEFAULT_PRESENCE_TIMEOUT_MS = 30_000;
export const DEFAULT_AUTO_VERSION_IDLE_MS = 30 * 60_000;

const defaultCreateAutoVersion: CreateAutoVersion = (documentId, content) =>
  documentVersionService.createAutoVersion(documentId, content);

/** Longest presence color accepted from a client (e.g. "#1f2937" or "hsl(210 50% 40%)"). */
const MAX_PRESENCE_COLOR_LENGTH = 32;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The presence state as others will see it: the client's own fields (cursor, selection...)
 * with `user` replaced by the authenticated identity. Only `color` is kept from the client's
 * `user`, so nobody can appear under another name.
 */
function withServerIdentity(
  state: Record<string, unknown>,
  client: CollaborationClient,
): Record<string, unknown> {
  const claimed = isPlainObject(state.user) ? state.user : {};
  const color =
    typeof claimed.color === "string" && claimed.color.length <= MAX_PRESENCE_COLOR_LENGTH
      ? claimed.color
      : undefined;
  return {
    ...state,
    user: {
      id: client.userId,
      name: client.displayName,
      ...(color !== undefined ? { color } : {}),
    },
  };
}

// ─── Internal state ──────────────────────────────────────────────────────────

interface SessionMember {
  client: CollaborationClient;
  canEdit: boolean;
  /** True while the join is still in progress: receives no relays and may not send updates. */
  pending: boolean;
  /** Increments per access re-check; only the latest re-check's result is applied. */
  accessSeq: number;
  /** Awareness client IDs this connection has published presence for. */
  awarenessClientIds: Set<number>;
}

interface DocumentSession {
  documentId: string;
  workspaceId: string;
  doc: Y.Doc;
  /** Presence of everyone in the document (never persisted). */
  awareness: Awareness;
  /** Awareness client ID → connection (client ID) that owns it. */
  awarenessOwners: Map<number, string>;
  /** Awareness client ID → when its presence was last published (manager clock). */
  awarenessLastSeen: Map<number, number>;
  presenceSweepTimer: NodeJS.Timeout | null;
  members: Map<string, SessionMember>;
  /** Revision last loaded or written by this session (optimistic concurrency on persist). */
  revision: number;
  dirty: boolean;
  firstDirtyAt: number | null;
  /** False while the document must still be built from its stored JSON by a client. */
  seeded: boolean;
  seederId: string | null;
  seedContent: unknown;
  /**
   * When the content was last edited (manager clock): the stored content's timestamp on load,
   * then every client edit (the seed is not an edit). Null if unknown: no automatic version
   * until the first edit sets it.
   */
  lastEditAt: number | null;
  /** Incremented per client edit that changed the document. */
  editCount: number;
  tooLarge: boolean;
  closed: boolean;
  persistTimer: NodeJS.Timeout | null;
  unloadTimer: NodeJS.Timeout | null;
  persisting: Promise<void> | null;
  persistQueued: boolean;
}

function unrefTimer(timer: NodeJS.Timeout): NodeJS.Timeout {
  timer.unref?.();
  return timer;
}

/**
 * In-memory live editing sessions, one per open document (single server instance; no Redis).
 *
 * - Clients exchange Yjs updates; the server keeps the authoritative Y.Doc, relays each
 *   effective change to the other members, and persists the Yjs state plus a ProseMirror JSON
 *   snapshot (so REST reads, versions and restores keep working on JSON).
 * - Persistence: 2s after the last edit, at least every 10s while editing, when the last member
 *   leaves, and on shutdown. Writes are revision-guarded: if the content changed outside the
 *   session (restore), the session is reset instead of overwriting it.
 * - Access is checked on join and re-checked whenever a hook reports a change for the user.
 *
 * Join/revocation race: a join reads access, then registers the member synchronously. Every
 * hook increments `accessEpoch` before acting. If the epoch moved between the read and the
 * registration, the join re-checks access after registering, so a change that committed
 * meanwhile is never missed: either the hook sees the registered member, or the join sees the
 * changed epoch.
 */
export class CollaborationSessionManager implements CollaborationHooks {
  private readonly sessions = new Map<string, DocumentSession>();
  private readonly loading = new Map<string, Promise<DocumentSession | null>>();
  /** clientId → documentIds the client has joined. */
  private readonly clientDocuments = new Map<string, Set<string>>();
  private accessEpoch = 0;
  private shuttingDown = false;

  private readonly repository: Pick<CollaborationRepository, "loadDocumentState" | "persistState">;
  private readonly resolveAccess: ResolveCollaborationAccess;
  private readonly createAutoVersion: CreateAutoVersion;
  private readonly autoVersionIdleMs: number;
  private readonly persistDebounceMs: number;
  private readonly persistMaxWaitMs: number;
  private readonly persistRetryMs: number;
  private readonly unloadDelayMs: number;
  private readonly maxDocumentsPerClient: number;
  private readonly maxStateBytes: number;
  private readonly maxAwarenessClientsPerMember: number;
  private readonly presenceTimeoutMs: number;
  private readonly now: () => number;

  constructor(options: CollaborationSessionManagerOptions = {}) {
    this.repository = options.repository ?? collaborationRepository;
    this.resolveAccess = options.resolveAccess ?? resolveCollaborationAccess;
    this.createAutoVersion = options.createAutoVersion ?? defaultCreateAutoVersion;
    this.autoVersionIdleMs = options.autoVersionIdleMs ?? DEFAULT_AUTO_VERSION_IDLE_MS;
    this.persistDebounceMs = options.persistDebounceMs ?? DEFAULT_PERSIST_DEBOUNCE_MS;
    this.persistMaxWaitMs = options.persistMaxWaitMs ?? DEFAULT_PERSIST_MAX_WAIT_MS;
    this.persistRetryMs = options.persistRetryMs ?? DEFAULT_PERSIST_RETRY_MS;
    this.unloadDelayMs = options.unloadDelayMs ?? DEFAULT_UNLOAD_DELAY_MS;
    this.maxDocumentsPerClient =
      options.maxDocumentsPerClient ?? DEFAULT_MAX_DOCUMENTS_PER_CLIENT;
    this.maxStateBytes = options.maxStateBytes ?? DEFAULT_MAX_STATE_BYTES;
    this.maxAwarenessClientsPerMember =
      options.maxAwarenessClientsPerMember ?? DEFAULT_MAX_AWARENESS_CLIENTS_PER_MEMBER;
    this.presenceTimeoutMs = options.presenceTimeoutMs ?? DEFAULT_PRESENCE_TIMEOUT_MS;
    // Read through a wrapper, so a replaced Date.now (fake timers) is honored
    this.now = options.now ?? (() => Date.now());
  }

  // ─── Introspection (tests, logging) ───────────────────────────────────────

  get sessionCount(): number {
    return this.sessions.size;
  }

  hasSession(documentId: string): boolean {
    return this.sessions.has(documentId);
  }

  memberCount(documentId: string): number {
    return this.sessions.get(documentId)?.members.size ?? 0;
  }

  // ─── Client operations ────────────────────────────────────────────────────

  async join(
    client: CollaborationClient,
    documentId: string,
    stateVector?: Uint8Array,
  ): Promise<JoinOutcome> {
    if (this.shuttingDown) {
      return { status: "UNAVAILABLE" };
    }

    if (stateVector) {
      try {
        Y.decodeStateVector(stateVector);
      } catch {
        return { status: "INVALID_STATE_VECTOR" };
      }
    }

    const joined = this.clientDocuments.get(client.id);
    if (!joined?.has(documentId) && (joined?.size ?? 0) >= this.maxDocumentsPerClient) {
      return { status: "LIMIT_EXCEEDED" };
    }

    // 1. Access (read before the epoch check below)
    const epoch = this.accessEpoch;
    const access = await this.resolveAccess(documentId, client.userId);
    if (!access) {
      return { status: "NOT_FOUND" };
    }

    // 2. Session (shared, loaded once)
    const session = await this.getOrLoadSession(documentId);
    if (!session || session.closed || session.workspaceId !== access.workspaceId) {
      return { status: "NOT_FOUND" };
    }
    if (this.shuttingDown) {
      return { status: "UNAVAILABLE" };
    }
    // A socket that disconnected during the awaits has already run its leaveAll: never
    // register it (it would never be removed)
    if (!client.isConnected()) {
      return { status: "DISCONNECTED" };
    }

    // 3. Register synchronously after the checks above (pending until the join completes)
    let member = session.members.get(client.id);
    if (member) {
      member.client = client;
      member.canEdit = access.canEdit;
      member.pending = true;
    } else {
      member = {
        client,
        canEdit: access.canEdit,
        pending: true,
        accessSeq: 0,
        awarenessClientIds: new Set(),
      };
      session.members.set(client.id, member);
      let documents = this.clientDocuments.get(client.id);
      if (!documents) {
        documents = new Set();
        this.clientDocuments.set(client.id, documents);
      }
      documents.add(documentId);
    }
    this.cancelUnload(session);

    // 4. An access change was reported while this join was reading: re-check now
    if (this.accessEpoch !== epoch) {
      await this.recheckMember(session, client.id);
      if (session.closed || session.members.get(client.id) !== member) {
        return { status: "NOT_FOUND" };
      }
      if (!client.isConnected()) {
        this.removeMember(session, client.id);
        return { status: "DISCONNECTED" };
      }
    }

    // 5. Sync data, computed synchronously with leaving `pending`, so no change is missed:
    //    everything applied before is in `update`, everything after is relayed
    const data: DocJoinResult = {
      documentId,
      canEdit: member.canEdit,
      update: stateVector
        ? Y.encodeStateAsUpdate(session.doc, stateVector)
        : Y.encodeStateAsUpdate(session.doc),
      stateVector: Y.encodeStateVector(session.doc),
      awareness: encodeAwarenessUpdate(session.awareness, [
        ...session.awareness.getStates().keys(),
      ]),
    };
    member.pending = false;

    if (!session.seeded) {
      if (member.canEdit && (session.seederId === null || session.seederId === client.id)) {
        session.seederId = client.id;
        data.seed = session.seedContent;
      } else {
        data.awaitingSeed = true;
        data.content = session.seedContent;
      }
    }

    return { status: "JOINED", data };
  }

  applyUpdate(client: CollaborationClient, documentId: string, update: Uint8Array): UpdateOutcome {
    if (this.shuttingDown) {
      return { status: "UNAVAILABLE" };
    }
    const session = this.sessions.get(documentId);
    const member = session?.members.get(client.id);
    if (!session || !member || member.pending || session.closed) {
      return { status: "NOT_JOINED" };
    }
    if (!member.canEdit) {
      return { status: "FORBIDDEN" };
    }
    if (session.tooLarge) {
      return { status: "DOCUMENT_TOO_LARGE" };
    }
    // Until the seed arrives, only the seeding client may write: other edits would be merged
    // next to the seeded content instead of into it
    if (!session.seeded && session.seederId !== client.id) {
      return { status: "SEED_PENDING" };
    }

    // First edit after a long pause: keep the content as it is now (before this edit) as the
    // automatic version. Computed only when due, never per keystroke.
    const contentBeforeEdit = this.isAutoVersionDue(session)
      ? yDocToProseMirrorJson(session.doc)
      : undefined;
    const editCountBefore = session.editCount;

    try {
      // Origin = client ID: the update handler relays to everyone else
      Y.applyUpdate(session.doc, update, client.id);
    } catch (err) {
      logger.warn(
        { err, documentId, socketId: client.id, userId: client.userId },
        "Invalid Yjs update received; removing the client from the session",
      );
      this.evict(session, client.id, "RESET");
      return { status: "INVALID_UPDATE" };
    }

    // Only if the update changed something (a duplicate update is not an edit)
    if (contentBeforeEdit !== undefined && session.editCount !== editCountBefore) {
      this.saveAutoVersion(session, contentBeforeEdit);
    }

    return { status: "APPLIED" };
  }

  /**
   * Presence (cursor, selection, name) from a joined client, viewers included. The update is
   * checked entry by entry before anything is applied:
   * - a connection may only publish its own awareness client IDs: the first connection to use
   *   an ID owns it until it leaves, and IDs owned by another connection are refused;
   * - each state must be an object (or null, to remove the client's own presence);
   * - `user` is replaced with the authenticated identity (only the color is the client's).
   * The rewritten update is applied to the session's awareness, which relays what changed.
   */
  applyAwarenessUpdate(
    client: CollaborationClient,
    documentId: string,
    update: Uint8Array,
  ): AwarenessOutcome {
    const session = this.sessions.get(documentId);
    const member = session?.members.get(client.id);
    if (!session || !member || member.pending || session.closed) {
      return { status: "NOT_JOINED" };
    }

    let entries: AwarenessEntry[];
    try {
      entries = decodeAwarenessUpdate(update);
    } catch (err) {
      if (err instanceof AwarenessDecodeError) {
        return { status: "INVALID_UPDATE" };
      }
      throw err;
    }

    // Validate everything before changing anything
    const newIds = new Set<number>();
    for (const entry of entries) {
      if (entry.state !== null && !isPlainObject(entry.state)) {
        return { status: "INVALID_UPDATE" };
      }
      // The server's own awareness ID is never a client's (its state would never time out)
      if (entry.clientId === session.awareness.clientID) {
        return { status: "FORBIDDEN" };
      }
      const owner = session.awarenessOwners.get(entry.clientId);
      if (owner !== undefined && owner !== client.id) {
        return { status: "FORBIDDEN" };
      }
      if (owner === undefined && entry.state !== null) {
        newIds.add(entry.clientId);
      }
    }
    if (member.awarenessClientIds.size + newIds.size > this.maxAwarenessClientsPerMember) {
      return { status: "LIMIT_EXCEEDED" };
    }

    for (const clientId of newIds) {
      session.awarenessOwners.set(clientId, client.id);
      member.awarenessClientIds.add(clientId);
    }

    const sanitized = entries.map((entry) => ({
      clientId: entry.clientId,
      clock: entry.clock,
      state: isPlainObject(entry.state) ? withServerIdentity(entry.state, client) : null,
    }));
    // Origin = connection ID: the awareness update handler relays to everyone else
    applyAwarenessUpdate(session.awareness, encodeAwarenessEntries(sanitized), client.id);

    const now = this.now();
    for (const entry of sanitized) {
      if (entry.state !== null && session.awarenessOwners.get(entry.clientId) === client.id) {
        session.awarenessLastSeen.set(entry.clientId, now);
      }
    }
    return { status: "APPLIED" };
  }

  /** Returns false if the client was not in the session. */
  leave(clientId: string, documentId: string): boolean {
    const session = this.sessions.get(documentId);
    if (!session || !session.members.has(clientId)) {
      return false;
    }
    this.removeMember(session, clientId);
    return true;
  }

  /** On disconnect. */
  leaveAll(clientId: string): void {
    const documents = this.clientDocuments.get(clientId);
    if (!documents) {
      return;
    }
    for (const documentId of [...documents]) {
      this.leave(clientId, documentId);
    }
    this.clientDocuments.delete(clientId);
  }

  /**
   * Graceful shutdown: refuse new joins and edits, persist every dirty session, then drop all
   * sessions. Call before the Socket.IO server and the database are closed.
   */
  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    const sessions = [...this.sessions.values()];
    await Promise.allSettled(sessions.map((session) => this.persist(session)));
    for (const session of sessions) {
      this.disposeSession(session);
    }
    this.clientDocuments.clear();
  }

  // ─── Hooks (post-commit, from other modules) ──────────────────────────────

  documentsDeleted(documentIds: readonly string[]): void {
    this.accessEpoch++;
    for (const documentId of documentIds) {
      const session = this.sessions.get(documentId);
      if (session) {
        this.closeSession(session, "DELETED");
      }
    }
  }

  workspaceDeleted(workspaceId: string): void {
    this.accessEpoch++;
    for (const session of this.sessionsInWorkspace(workspaceId)) {
      this.closeSession(session, "DELETED");
    }
  }

  membershipRevoked(workspaceId: string, userId: string): void {
    this.accessEpoch++;
    for (const session of this.sessionsInWorkspace(workspaceId)) {
      for (const [clientId, member] of [...session.members]) {
        if (member.client.userId === userId) {
          this.evict(session, clientId, "ACCESS_REVOKED");
        }
      }
    }
  }

  memberAccessChanged(workspaceId: string, userId: string): void {
    this.accessEpoch++;
    for (const session of this.sessionsInWorkspace(workspaceId)) {
      for (const [clientId, member] of session.members) {
        if (member.client.userId === userId) {
          void this.recheckMember(session, clientId);
        }
      }
    }
  }

  documentContentReset(documentId: string): void {
    this.accessEpoch++;
    const session = this.sessions.get(documentId);
    if (session) {
      // No persist: the stored content is the new truth
      this.closeSession(session, "RESET");
    }
  }

  /** A comment on the document changed (REST): tell everyone who has it open. */
  commentChanged(documentId: string, event: CommentRealtimeEvent): void {
    const eventName: CollaborationServerEvent =
      event.type === "created"
        ? "comment:created"
        : event.type === "updated"
          ? "comment:updated"
          : "comment:deleted";
    const payload =
      event.type === "deleted"
        ? { documentId, commentId: event.commentId }
        : { documentId, comment: event.comment };
    this.sendToMembers(documentId, eventName, payload);
  }

  /** A PRD's details changed (REST): tell everyone who has it open. */
  prdChanged(documentId: string): void {
    this.sendToMembers(documentId, "prd:changed", { documentId });
  }

  /** A blog post's details changed (REST): tell everyone who has it open. */
  blogChanged(documentId: string): void {
    this.sendToMembers(documentId, "blog:changed", { documentId });
  }

  /** A research paper's details changed (REST): tell everyone who has it open. */
  paperChanged(documentId: string): void {
    this.sendToMembers(documentId, "paper:changed", { documentId });
  }

  /** A resume's details changed (REST): tell everyone who has it open. */
  resumeChanged(documentId: string): void {
    this.sendToMembers(documentId, "resume:changed", { documentId });
  }

  private sendToMembers(
    documentId: string,
    event: CollaborationServerEvent,
    payload: unknown,
  ): void {
    const session = this.sessions.get(documentId);
    if (!session || session.closed) {
      return;
    }
    for (const member of session.members.values()) {
      if (!member.pending) {
        member.client.send(event, payload);
      }
    }
  }

  /**
   * Saves the document's live session now, if one is open (before a version is taken or
   * restored, so it includes the latest edits). Resolves when the write finished or failed;
   * a failure is logged and retried by the session as usual.
   */
  async flushDocument(documentId: string): Promise<void> {
    const session = this.sessions.get(documentId);
    if (session && !session.closed) {
      await this.persist(session);
    }
  }

  // ─── Session lifecycle ────────────────────────────────────────────────────

  private sessionsInWorkspace(workspaceId: string): DocumentSession[] {
    return [...this.sessions.values()].filter((session) => session.workspaceId === workspaceId);
  }

  private getOrLoadSession(documentId: string): Promise<DocumentSession | null> {
    const existing = this.sessions.get(documentId);
    if (existing && !existing.closed) {
      return Promise.resolve(existing);
    }
    let loading = this.loading.get(documentId);
    if (!loading) {
      loading = this.loadSession(documentId).finally(() => {
        this.loading.delete(documentId);
      });
      this.loading.set(documentId, loading);
    }
    return loading;
  }

  private async loadSession(documentId: string): Promise<DocumentSession | null> {
    const stored = await this.repository.loadDocumentState(documentId);
    if (!stored || this.shuttingDown) {
      return null;
    }

    const doc = new Y.Doc();
    let seeded = true;
    let seedContent: unknown = null;

    if (stored.yjsState) {
      try {
        Y.applyUpdate(doc, stored.yjsState);
      } catch (err) {
        // Unreadable state: rebuild from the JSON snapshot; the next persist replaces it
        logger.error({ err, documentId }, "Stored Yjs state is unreadable; reseeding from JSON");
        doc.destroy();
        return this.createSession(documentId, stored.workspaceId, stored.revision, new Y.Doc(), {
          seeded: !hasProseMirrorContent(stored.content),
          seedContent: stored.content,
          lastEditAt: stored.updatedAt?.getTime() ?? null,
        });
      }
    } else if (hasProseMirrorContent(stored.content)) {
      seeded = false;
      seedContent = stored.content;
    }

    return this.createSession(documentId, stored.workspaceId, stored.revision, doc, {
      seeded,
      seedContent,
      lastEditAt: stored.updatedAt?.getTime() ?? null,
    });
  }

  private createSession(
    documentId: string,
    workspaceId: string,
    revision: number,
    doc: Y.Doc,
    seed: { seeded: boolean; seedContent: unknown; lastEditAt: number | null },
  ): DocumentSession {
    // The server has no presence of its own: drop the empty local state Awareness starts with.
    // Awareness is destroyed together with the doc (doc.destroy() in disposeSession).
    // Presence timeouts are enforced by this manager's own sweep (sweepPresence), on the
    // manager's clock. y-protocols' built-in check reads a clock captured when lib0 loaded,
    // so it stays only as a backup; its timer must not keep the process alive.
    const awareness = new Awareness(doc);
    awareness.setLocalState(null);
    (awareness as unknown as { _checkInterval?: { unref?: () => void } })._checkInterval?.unref?.();

    const session: DocumentSession = {
      documentId,
      workspaceId,
      doc,
      awareness,
      awarenessOwners: new Map(),
      awarenessLastSeen: new Map(),
      presenceSweepTimer: null,
      members: new Map(),
      revision,
      dirty: false,
      firstDirtyAt: null,
      seeded: seed.seeded,
      seederId: null,
      seedContent: seed.seeded ? null : seed.seedContent,
      lastEditAt: seed.lastEditAt,
      editCount: 0,
      tooLarge: false,
      closed: false,
      persistTimer: null,
      unloadTimer: null,
      persisting: null,
      persistQueued: false,
    };
    // Registered after loading, so only changes made in this session are relayed/persisted.
    // Yjs emits "update" only for transactions that changed something.
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      this.onDocumentUpdate(session, update, origin);
    });
    awareness.on(
      "update",
      (
        changes: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown,
      ) => {
        this.onAwarenessChange(session, changes, origin);
      },
    );
    this.sessions.set(documentId, session);
    session.presenceSweepTimer = unrefTimer(
      setInterval(() => this.sweepPresence(session), Math.max(1_000, this.presenceTimeoutMs / 6)),
    );
    // Nobody may join (e.g. the joiner's access check fails): unload it when idle
    this.scheduleUnload(session);
    return session;
  }

  private onDocumentUpdate(session: DocumentSession, update: Uint8Array, origin: unknown): void {
    if (session.closed) {
      return;
    }
    const originId = typeof origin === "string" ? origin : null;

    if (!session.seeded && originId !== null && originId === session.seederId) {
      // The seed rebuilds the stored content: not an edit
      session.seeded = true;
      session.seederId = null;
      session.seedContent = null;
    } else if (originId !== null) {
      session.editCount++;
      session.lastEditAt = this.now();
    }

    for (const [clientId, member] of session.members) {
      if (clientId !== originId && !member.pending) {
        member.client.send("doc:update", { documentId: session.documentId, update });
      }
    }

    this.markDirty(session);
  }

  /**
   * Relays presence changes to every joined member except the connection they came from.
   * Removals (leave, eviction, 30s timeout) come from the server and reach everyone.
   */
  private onAwarenessChange(
    session: DocumentSession,
    changes: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ): void {
    if (session.closed) {
      return;
    }
    for (const awarenessId of changes.removed) {
      session.awarenessLastSeen.delete(awarenessId);
      const owner = session.awarenessOwners.get(awarenessId);
      if (owner !== undefined) {
        session.awarenessOwners.delete(awarenessId);
        session.members.get(owner)?.awarenessClientIds.delete(awarenessId);
      }
    }

    const changed = [...changes.added, ...changes.updated, ...changes.removed];
    if (changed.length === 0) {
      return;
    }
    const update = encodeAwarenessUpdate(session.awareness, changed);
    const originId = typeof origin === "string" ? origin : null;
    for (const [clientId, member] of session.members) {
      if (clientId !== originId && !member.pending) {
        member.client.send("awareness:update", { documentId: session.documentId, update });
      }
    }
  }

  /** True if the next edit is the first after a long pause (the seed does not count). */
  private isAutoVersionDue(session: DocumentSession): boolean {
    return (
      session.seeded &&
      session.lastEditAt !== null &&
      this.now() - session.lastEditAt >= this.autoVersionIdleMs
    );
  }

  /** Fire-and-forget: a failure only loses the automatic version, never the edit. */
  private saveAutoVersion(session: DocumentSession, content: unknown): void {
    if (!hasProseMirrorContent(content)) {
      return;
    }
    const { documentId } = session;
    this.createAutoVersion(documentId, content).catch((err: unknown) => {
      logger.error({ err, documentId }, "Failed to save the automatic version");
    });
  }

  /** Removes presence that was not renewed within the timeout (a client that vanished). */
  private sweepPresence(session: DocumentSession): void {
    if (session.closed) {
      return;
    }
    const cutoff = this.now() - this.presenceTimeoutMs;
    const expired = [...session.awarenessLastSeen]
      .filter(([, lastSeen]) => lastSeen <= cutoff)
      .map(([awarenessId]) => awarenessId);
    if (expired.length > 0) {
      // The update handler releases ownership and tells everyone
      removeAwarenessStates(session.awareness, expired, "timeout");
      for (const awarenessId of expired) {
        session.awarenessLastSeen.delete(awarenessId);
      }
    }
  }

  private removeMember(session: DocumentSession, clientId: string): void {
    const member = session.members.get(clientId);
    session.members.delete(clientId);

    // Remove the connection's cursors for everyone still in the document
    const awarenessIds = member ? [...member.awarenessClientIds] : [];
    if (awarenessIds.length > 0 && !session.closed) {
      removeAwarenessStates(session.awareness, awarenessIds, "leave");
    }
    for (const awarenessId of awarenessIds) {
      session.awarenessOwners.delete(awarenessId);
      session.awarenessLastSeen.delete(awarenessId);
    }
    const documents = this.clientDocuments.get(clientId);
    documents?.delete(session.documentId);
    if (documents && documents.size === 0) {
      this.clientDocuments.delete(clientId);
    }

    if (session.seederId === clientId) {
      this.assignSeeder(session);
    }

    if (session.members.size === 0 && !session.closed) {
      if (session.dirty) {
        void this.persist(session);
      }
      this.scheduleUnload(session);
    }
  }

  private evict(session: DocumentSession, clientId: string, reason: SessionCloseReason): void {
    const member = session.members.get(clientId);
    if (!member) {
      return;
    }
    this.removeMember(session, clientId);
    member.client.send("doc:closed", { documentId: session.documentId, reason });
  }

  /** Picks the next editor to build an unseeded document, if any. */
  private assignSeeder(session: DocumentSession): void {
    session.seederId = null;
    if (session.seeded || session.closed) {
      return;
    }
    for (const [clientId, member] of session.members) {
      if (member.canEdit && !member.pending) {
        session.seederId = clientId;
        member.client.send("doc:seed", {
          documentId: session.documentId,
          content: session.seedContent,
        });
        return;
      }
    }
  }

  private async recheckMember(session: DocumentSession, clientId: string): Promise<void> {
    const member = session.members.get(clientId);
    if (!member) {
      return;
    }
    const seq = ++member.accessSeq;

    let access: Awaited<ReturnType<ResolveCollaborationAccess>>;
    try {
      access = await this.resolveAccess(session.documentId, member.client.userId);
    } catch (err) {
      logger.error(
        { err, documentId: session.documentId, userId: member.client.userId },
        "Failed to re-check collaboration access; keeping the current permission",
      );
      return;
    }

    // Superseded by a newer re-check, or the member left meanwhile
    if (session.members.get(clientId) !== member || seq !== member.accessSeq || session.closed) {
      return;
    }

    if (!access) {
      this.evict(session, clientId, "ACCESS_REVOKED");
      return;
    }

    if (member.canEdit === access.canEdit) {
      return;
    }
    member.canEdit = access.canEdit;
    if (!member.pending) {
      member.client.send("doc:access", {
        documentId: session.documentId,
        canEdit: access.canEdit,
      });
    }
    if (!session.seeded) {
      if (!access.canEdit && session.seederId === clientId) {
        this.assignSeeder(session);
      } else if (access.canEdit && session.seederId === null) {
        this.assignSeeder(session);
      }
    }
  }

  /** Removes the session and tells every member why. Unsaved changes are discarded. */
  private closeSession(session: DocumentSession, reason: SessionCloseReason): void {
    if (session.closed) {
      return;
    }
    const members = [...session.members];
    this.disposeSession(session);
    for (const [clientId, member] of members) {
      const documents = this.clientDocuments.get(clientId);
      documents?.delete(session.documentId);
      if (documents && documents.size === 0) {
        this.clientDocuments.delete(clientId);
      }
      member.client.send("doc:closed", { documentId: session.documentId, reason });
    }
  }

  private disposeSession(session: DocumentSession): void {
    session.closed = true;
    if (session.persistTimer) {
      clearTimeout(session.persistTimer);
      session.persistTimer = null;
    }
    if (session.presenceSweepTimer) {
      clearInterval(session.presenceSweepTimer);
      session.presenceSweepTimer = null;
    }
    this.cancelUnload(session);
    if (this.sessions.get(session.documentId) === session) {
      this.sessions.delete(session.documentId);
    }
    session.members.clear();
    session.doc.destroy();
  }

  private scheduleUnload(session: DocumentSession): void {
    this.cancelUnload(session);
    session.unloadTimer = unrefTimer(
      setTimeout(() => {
        session.unloadTimer = null;
        void this.unloadIfIdle(session);
      }, this.unloadDelayMs),
    );
  }

  private cancelUnload(session: DocumentSession): void {
    if (session.unloadTimer) {
      clearTimeout(session.unloadTimer);
      session.unloadTimer = null;
    }
  }

  private async unloadIfIdle(session: DocumentSession): Promise<void> {
    if (session.closed || session.members.size > 0) {
      return;
    }
    await this.persist(session);
    if (session.closed || session.members.size > 0) {
      return;
    }
    if (session.dirty) {
      // The persist failed: keep the changes in memory and try again later
      this.scheduleUnload(session);
      return;
    }
    this.disposeSession(session);
  }

  // ─── Persistence ──────────────────────────────────────────────────────────

  private markDirty(session: DocumentSession): void {
    session.dirty = true;
    const now = this.now();
    if (session.firstDirtyAt === null) {
      session.firstDirtyAt = now;
    }
    const untilMaxWait = session.firstDirtyAt + this.persistMaxWaitMs - now;
    this.schedulePersist(session, Math.max(0, Math.min(this.persistDebounceMs, untilMaxWait)));
  }

  private schedulePersist(session: DocumentSession, delayMs: number): void {
    if (session.persistTimer) {
      clearTimeout(session.persistTimer);
    }
    session.persistTimer = unrefTimer(
      setTimeout(() => {
        session.persistTimer = null;
        void this.persist(session);
      }, delayMs),
    );
  }

  /** Persists now (if dirty). Concurrent calls share one run; a call during a run queues one more. */
  private persist(session: DocumentSession): Promise<void> {
    if (session.persisting) {
      session.persistQueued = true;
      return session.persisting;
    }
    session.persisting = (async () => {
      try {
        do {
          session.persistQueued = false;
          await this.persistOnce(session);
        } while (session.persistQueued && !session.closed);
      } finally {
        session.persisting = null;
      }
    })();
    return session.persisting;
  }

  private async persistOnce(session: DocumentSession): Promise<void> {
    if (session.closed || !session.dirty) {
      return;
    }
    if (session.persistTimer) {
      clearTimeout(session.persistTimer);
      session.persistTimer = null;
    }

    // Snapshot synchronously: edits arriving during the write mark the session dirty again
    session.dirty = false;
    session.firstDirtyAt = null;
    const state = Y.encodeStateAsUpdate(session.doc);
    const content = yDocToProseMirrorJson(session.doc);

    let result: Awaited<ReturnType<CollaborationRepository["persistState"]>>;
    try {
      result = await this.repository.persistState(
        session.documentId,
        session.revision,
        state,
        content,
      );
    } catch (err) {
      logger.error(
        { err, documentId: session.documentId },
        "Failed to persist collaboration session; will retry",
      );
      if (!session.closed) {
        session.dirty = true;
        if (session.firstDirtyAt === null) {
          session.firstDirtyAt = this.now();
        }
        this.schedulePersist(session, this.persistRetryMs);
      }
      return;
    }

    if (session.closed) {
      return;
    }

    switch (result.status) {
      case "SUCCESS":
        session.revision = result.revision;
        if (state.byteLength > this.maxStateBytes && !session.tooLarge) {
          session.tooLarge = true;
          logger.warn(
            { documentId: session.documentId, stateBytes: state.byteLength },
            "Document exceeds the live editing size limit; further edits are refused",
          );
        }
        return;
      case "NOT_FOUND":
        // Deleted: never resurrect it
        this.closeSession(session, "DELETED");
        return;
      case "CONFLICT":
        // Replaced outside the session (e.g. restore whose hook has not run yet): the stored
        // content wins; clients rejoin and load it
        logger.warn(
          {
            documentId: session.documentId,
            sessionRevision: session.revision,
            currentRevision: result.currentRevision,
          },
          "Content changed outside the collaboration session; resetting the session",
        );
        this.closeSession(session, "RESET");
        return;
    }
  }
}
