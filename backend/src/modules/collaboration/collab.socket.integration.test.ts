import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import * as Y from "yjs";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { prisma } from "../../lib/prisma.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { initSocketServer, closeSocketServer } from "../../lib/socket.js";
import { socketConnectionHandlers, collaborationSessions } from "../../socket-handlers.js";
import { signAccessToken } from "../../lib/jwt.js";
import { documentRepository } from "../documents/document.repository.js";
import { documentService } from "../documents/document.service.js";
import { membershipService } from "../memberships/membership.service.js";
import {
  AUTO_VERSION_NAME,
  documentVersionService,
} from "../document-versions/document-version.service.js";
import { commentService } from "../comments/comment.service.js";
import { DEFAULT_AUTO_VERSION_IDLE_MS } from "./collab.session-manager.js";
import { isJsonEqual } from "../../lib/json-equal.js";
import { documentContentService } from "../document-content/document-content.service.js";
import { ConflictError } from "../../errors/app.error.js";
import { yDocToProseMirrorJson } from "./yjs-prosemirror.js";

// ---------------------------------------------------------------------------
// Real-time collaboration, end to end: real Socket.IO server and clients, real services,
// real PostgreSQL (the test branch, guarded by assertTestDatabaseSafety). Nothing is mocked.
//
// Each test creates its own document; per-test users are created where a test changes a
// membership. Fixtures are removed in afterAll (workspace cascade + users by email prefix).
// Run sequentially with the other integration suites (npm run test:integration).
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-collab-";
const TEST_PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

let ownerId: string;
let editorId: string;
let viewerId: string;
let outsiderId: string;
let workspaceId: string;

let httpServer: http.Server;
let port: number;
const clients: ClientSocket[] = [];

// ─── Fixtures ────────────────────────────────────────────────────────────────

async function createUser(label: string): Promise<string> {
  const user = await prisma.user.create({
    data: {
      email: `${TEST_PREFIX}${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`,
      passwordHash: TEST_PASSWORD_HASH,
      name: `Collab ${label}`,
    },
  });
  return user.id;
}

async function createDocument(): Promise<string> {
  const document = await documentRepository.create({
    workspaceId,
    name: `${TEST_PREFIX}doc-${Date.now()}`,
    createdById: ownerId,
  });
  return document.id;
}

// ─── Socket helpers ──────────────────────────────────────────────────────────

async function connect(userId: string): Promise<ClientSocket> {
  const client = ioClient(`http://localhost:${port}`, {
    auth: { token: signAccessToken({ userId }) },
    transports: ["websocket"],
    autoConnect: false,
    reconnection: false,
  });
  clients.push(client);
  await new Promise<void>((resolve, reject) => {
    client.once("connect", () => resolve());
    client.once("connect_error", (err) => reject(err));
    client.connect();
  });
  return client;
}

function emitAck(client: ClientSocket, event: string, payload: unknown): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No ack for ${event}`)), 10_000);
    client.emit(event, payload, (response: unknown) => {
      clearTimeout(timer);
      resolve(response);
    });
  });
}

function nextEvent<T = any>(client: ClientSocket, event: string, timeoutMs = 10_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const onEvent = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      client.off(event, onEvent);
      reject(new Error(`Timed out waiting for "${event}"`));
    }, timeoutMs);
    client.once(event, onEvent);
  });
}

/** Binary from Socket.IO arrives as a Buffer or an ArrayBuffer depending on the transport. */
function bytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new Error("Expected binary data");
}

async function join(client: ClientSocket, documentId: string): Promise<{ doc: Y.Doc; data: any }> {
  const response = await emitAck(client, "doc:join", { documentId });
  if (!response?.success) {
    throw new Error(`doc:join failed: ${JSON.stringify(response?.error)}`);
  }
  const doc = new Y.Doc();
  Y.applyUpdate(doc, bytes(response.data.update));
  return { doc, data: response.data };
}

/** Appends a paragraph locally and returns the update the editor would send. */
function appendParagraph(doc: Y.Doc, text: string): Uint8Array {
  const updates: Uint8Array[] = [];
  const onUpdate = (update: Uint8Array) => updates.push(update);
  doc.on("update", onUpdate);
  const fragment = doc.getXmlFragment("default");
  const paragraph = new Y.XmlElement("paragraph");
  fragment.insert(fragment.length, [paragraph]);
  const yText = new Y.XmlText();
  paragraph.insert(0, [yText]);
  yText.insert(0, text);
  doc.off("update", onUpdate);
  return Y.mergeUpdates(updates);
}

function paragraphJson(...texts: string[]) {
  return {
    type: "doc",
    content: texts.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
  };
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("Condition not met in time");
}

async function contentRow(documentId: string) {
  return prisma.documentContent.findUnique({
    where: { documentId },
    select: { content: true, revision: true, yjsState: true },
  });
}

/** Edits a document live and waits until the session has written it (last member leaves). */
async function makeLive(documentId: string, ...texts: string[]): Promise<void> {
  const client = await connect(ownerId);
  const { doc } = await join(client, documentId);
  for (const text of texts) {
    const ack = await emitAck(client, "doc:update", { documentId, update: appendParagraph(doc, text) });
    expect(ack).toMatchObject({ success: true });
  }
  await emitAck(client, "doc:leave", { documentId });
  await waitFor(async () => (await contentRow(documentId))?.yjsState != null);
}

// ─── Setup / teardown ────────────────────────────────────────────────────────

beforeAll(async () => {
  assertTestDatabaseSafety();

  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });

  ownerId = await createUser("owner");
  editorId = await createUser("editor");
  viewerId = await createUser("viewer");
  outsiderId = await createUser("outsider");

  const workspace = await prisma.workspace.create({ data: { name: `${TEST_PREFIX}workspace` } });
  workspaceId = workspace.id;
  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId, userId: ownerId, role: "OWNER" },
      { workspaceId, userId: editorId, role: "EDITOR" },
      { workspaceId, userId: viewerId, role: "VIEWER" },
    ],
  });

  httpServer = http.createServer();
  initSocketServer(httpServer, undefined, socketConnectionHandlers);
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  port = (httpServer.address() as AddressInfo).port;
}, 60_000);

afterEach(() => {
  for (const client of clients) {
    if (client.connected) client.disconnect();
  }
  clients.length = 0;
});

afterAll(async () => {
  // Write any open session before its rows are removed, then stop the server
  await collaborationSessions.shutdown();
  await closeSocketServer();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));

  if (workspaceId) {
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}, 60_000);

// =============================================================================

describe("Collaboration over Socket.IO (real database)", () => {
  it("two editors converge, and the session persists the Yjs state with its JSON snapshot", async () => {
    const documentId = await createDocument();
    const before = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });

    const owner = await connect(ownerId);
    const editor = await connect(editorId);
    const ownerSide = await join(owner, documentId);
    const editorSide = await join(editor, documentId);
    expect(ownerSide.data.canEdit).toBe(true);
    expect(editorSide.data.canEdit).toBe(true);

    const toEditor = nextEvent(editor, "doc:update");
    expect(
      await emitAck(owner, "doc:update", {
        documentId,
        update: appendParagraph(ownerSide.doc, "from owner"),
      }),
    ).toEqual({ success: true, data: { documentId } });
    Y.applyUpdate(editorSide.doc, bytes((await toEditor).update));

    const toOwner = nextEvent(owner, "doc:update");
    await emitAck(editor, "doc:update", {
      documentId,
      update: appendParagraph(editorSide.doc, "from editor"),
    });
    Y.applyUpdate(ownerSide.doc, bytes((await toOwner).update));

    const expected = paragraphJson("from owner", "from editor");
    expect(yDocToProseMirrorJson(ownerSide.doc)).toEqual(expected);
    expect(yDocToProseMirrorJson(editorSide.doc)).toEqual(expected);

    // Last member leaves → the session writes immediately
    await emitAck(owner, "doc:leave", { documentId });
    await emitAck(editor, "doc:leave", { documentId });
    await waitFor(async () => (await contentRow(documentId))?.yjsState != null);

    const row = await contentRow(documentId);
    expect(row!.content).toEqual(expected);
    expect(row!.revision).toBeGreaterThan(1);
    expect(yDocToProseMirrorJson(stateDoc(row!.yjsState!))).toEqual(expected);
    const after = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());

    // A later join (new session or not) gets the persisted content
    const late = await connect(viewerId);
    const lateSide = await join(late, documentId);
    expect(yDocToProseMirrorJson(lateSide.doc)).toEqual(expected);
  }, 30_000);

  it("viewers can follow but not edit; non-members cannot see the document", async () => {
    const documentId = await createDocument();
    const viewer = await connect(viewerId);
    const outsider = await connect(outsiderId);

    const viewerSide = await join(viewer, documentId);
    expect(viewerSide.data.canEdit).toBe(false);
    expect(
      await emitAck(viewer, "doc:update", {
        documentId,
        update: appendParagraph(viewerSide.doc, "nope"),
      }),
    ).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });

    expect(await emitAck(outsider, "doc:join", { documentId })).toMatchObject({
      success: false,
      error: { code: "NOT_FOUND" },
    });
    expect(
      await emitAck(outsider, "doc:update", { documentId, update: new Uint8Array([0, 0]) }),
    ).toMatchObject({ success: false, error: { code: "NOT_JOINED" } });
  }, 30_000);

  it("REST content writes are refused (409) once the document is edited live", async () => {
    const documentId = await createDocument();
    await makeLive(documentId, "live");
    const row = await contentRow(documentId);

    await expect(
      documentContentService.updateContent(documentId, ownerId, {
        content: paragraphJson("rest"),
        revision: row!.revision,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect((await contentRow(documentId))!.content).toEqual(paragraphJson("live"));
  }, 30_000);

  it("deleting the document closes the session, and unsaved edits never resurrect it", async () => {
    const documentId = await createDocument();
    const owner = await connect(ownerId);
    const { doc } = await join(owner, documentId);
    await emitAck(owner, "doc:update", { documentId, update: appendParagraph(doc, "unsaved") });

    const closed = nextEvent(owner, "doc:closed");
    await documentService.deleteDocument(workspaceId, ownerId, documentId);
    expect(await closed).toEqual({ documentId, reason: "DELETED" });

    // Past the persist debounce: nothing was written back
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(await prisma.document.findUnique({ where: { id: documentId } })).toBeNull();
    expect(await contentRow(documentId)).toBeNull();
  }, 30_000);

  it("removing a member evicts their sockets from the workspace's documents", async () => {
    const memberId = await createUser("removed");
    await prisma.workspaceMembership.create({
      data: { workspaceId, userId: memberId, role: "EDITOR" },
    });
    const documentId = await createDocument();
    const member = await connect(memberId);
    const { doc } = await join(member, documentId);

    const closed = nextEvent(member, "doc:closed");
    await membershipService.removeMember(ownerId, workspaceId, memberId);
    expect(await closed).toEqual({ documentId, reason: "ACCESS_REVOKED" });

    expect(
      await emitAck(member, "doc:update", { documentId, update: appendParagraph(doc, "after") }),
    ).toMatchObject({ success: false, error: { code: "NOT_JOINED" } });
    expect(await emitAck(member, "doc:join", { documentId })).toMatchObject({
      success: false,
      error: { code: "NOT_FOUND" },
    });
  }, 30_000);

  it("demoting an editor takes effect live (doc:access) without leaving the document", async () => {
    const memberId = await createUser("demoted");
    await prisma.workspaceMembership.create({
      data: { workspaceId, userId: memberId, role: "EDITOR" },
    });
    const documentId = await createDocument();
    const member = await connect(memberId);
    const { doc, data } = await join(member, documentId);
    expect(data.canEdit).toBe(true);

    const accessChanged = nextEvent(member, "doc:access");
    await membershipService.changeMemberRole(ownerId, workspaceId, memberId, { role: "VIEWER" });
    expect(await accessChanged).toEqual({ documentId, canEdit: false });

    expect(
      await emitAck(member, "doc:update", { documentId, update: appendParagraph(doc, "x") }),
    ).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
  }, 30_000);

  it("restoring a version resets the session and clears the live state; the next editor rebuilds it", async () => {
    const documentId = await createDocument();
    await prisma.documentVersion.create({
      data: { documentId, versionNumber: 1, content: paragraphJson("old"), createdById: ownerId },
    });
    await makeLive(documentId, "new");

    const owner = await connect(ownerId);
    await join(owner, documentId);
    const closed = nextEvent(owner, "doc:closed");
    const { revision } = (await contentRow(documentId))!;
    await documentVersionService.restoreVersion(documentId, 1, ownerId, {
      expectedRevision: revision,
    });
    expect(await closed).toEqual({ documentId, reason: "RESET" });

    const row = await contentRow(documentId);
    expect(row!.yjsState).toBeNull();
    expect(row!.content).toEqual(paragraphJson("old"));

    // Rejoining: the first editor is asked to build the document from the restored JSON
    const rejoined = await join(owner, documentId);
    expect(rejoined.data.seed).toEqual(paragraphJson("old"));
  }, 30_000);

  it("presence: others see your cursor under your real name, and it disappears when you disconnect", async () => {
    const documentId = await createDocument();
    const owner = await connect(ownerId);
    const viewer = await connect(viewerId);
    await join(owner, documentId);
    await join(viewer, documentId);

    const ownerPresence = new Awareness(new Y.Doc());
    ownerPresence.setLocalState({
      user: { name: "Someone Else", color: "#00aa00" },
      cursor: { anchor: 1, head: 1 },
    });
    const seenByViewer = new Awareness(new Y.Doc());
    seenByViewer.setLocalState(null);

    const arrived = nextEvent(viewer, "awareness:update");
    expect(
      await emitAck(owner, "awareness:update", {
        documentId,
        update: encodeAwarenessUpdate(ownerPresence, [ownerPresence.clientID]),
      }),
    ).toEqual({ success: true, data: { documentId } });
    applyAwarenessUpdate(seenByViewer, bytes((await arrived).update), "server");

    expect(seenByViewer.getStates().get(ownerPresence.clientID)).toEqual({
      user: { id: ownerId, name: "Collab owner", color: "#00aa00" },
      cursor: { anchor: 1, head: 1 },
    });

    const removed = nextEvent(viewer, "awareness:update");
    owner.disconnect();
    applyAwarenessUpdate(seenByViewer, bytes((await removed).update), "server");
    expect(seenByViewer.getStates().has(ownerPresence.clientID)).toBe(false);

    ownerPresence.destroy();
    seenByViewer.destroy();
  }, 30_000);

  it("auth:renew extends the connection without reconnecting", async () => {
    const client = await connect(editorId);
    const socketId = client.id;

    const response = await emitAck(client, "auth:renew", {
      token: signAccessToken({ userId: editorId }),
    });

    expect(response).toMatchObject({ success: true });
    expect(response.data.expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(client.connected).toBe(true);
    expect(client.id).toBe(socketId);

    expect(
      await emitAck(client, "auth:renew", { token: signAccessToken({ userId: ownerId }) }),
    ).toMatchObject({ success: false, error: { code: "RATE_LIMITED" } });
  }, 30_000);

  it("comments created, edited and deleted over REST reach everyone with the document open", async () => {
    const documentId = await createDocument();
    const owner = await connect(ownerId);
    const viewer = await connect(viewerId);
    await join(owner, documentId);
    await join(viewer, documentId);

    const created = nextEvent(viewer, "comment:created");
    const createdForAuthor = nextEvent(owner, "comment:created");
    const comment = await commentService.createComment(ownerId, {
      content: "Please check the intro",
      targetType: "DOCUMENT",
      targetId: documentId,
    });
    const event = await created;
    expect(event.documentId).toBe(documentId);
    expect(event.comment).toMatchObject({ id: comment.id, content: "Please check the intro" });
    // The author's own tabs get it too (clients de-duplicate by ID)
    expect((await createdForAuthor).comment.id).toBe(comment.id);

    const updated = nextEvent(viewer, "comment:updated");
    await commentService.updateComment(comment.id, ownerId, { content: "Intro is fine now" });
    expect((await updated).comment).toMatchObject({ id: comment.id, content: "Intro is fine now" });

    const deleted = nextEvent(viewer, "comment:deleted");
    await commentService.deleteComment(comment.id, ownerId);
    expect(await deleted).toEqual({ documentId, commentId: comment.id });
  }, 30_000);

  it("saving a version while editing live includes the edits not yet written", async () => {
    const documentId = await createDocument();
    const owner = await connect(ownerId);
    const { doc } = await join(owner, documentId);
    await emitAck(owner, "doc:update", { documentId, update: appendParagraph(doc, "unsaved") });

    // Immediately: the 2s save has not run yet; the service saves the session first
    const result = await documentVersionService.createVersion(documentId, ownerId, {
      name: "Checkpoint",
    });

    expect(result.isDuplicate).toBe(false);
    expect(result.version).toMatchObject({ kind: "MANUAL", name: "Checkpoint" });
    expect(result.version.content).toEqual(paragraphJson("unsaved"));
  }, 30_000);

  it("restoring keeps the replaced content as the automatic version and names the restore", async () => {
    const documentId = await createDocument();
    await prisma.documentVersion.create({
      data: { documentId, versionNumber: 1, content: paragraphJson("old"), createdById: ownerId },
    });
    await makeLive(documentId, "new");

    // No expectedRevision: live editors never know the current revision
    const result = await documentVersionService.restoreVersion(documentId, 1, ownerId, {});

    expect(result.version).toMatchObject({
      versionNumber: 3,
      kind: "RESTORE",
      name: "Restored from version 1",
    });
    const versions = await prisma.documentVersion.findMany({
      where: { documentId },
      orderBy: { versionNumber: "asc" },
      select: { versionNumber: true, kind: true, name: true, content: true, createdById: true },
    });
    expect(versions).toEqual([
      { versionNumber: 1, kind: "MANUAL", name: null, content: paragraphJson("old"), createdById: ownerId },
      {
        versionNumber: 2,
        kind: "AUTO",
        name: "Before restoring version 1",
        content: paragraphJson("new"),
        createdById: null,
      },
      {
        versionNumber: 3,
        kind: "RESTORE",
        name: "Restored from version 1",
        content: paragraphJson("old"),
        createdById: ownerId,
      },
    ]);
  }, 30_000);

  it("the first edit after a long pause keeps one automatic version, replaced after the next pause", async () => {
    const documentId = await createDocument();
    await makeLive(documentId, "first session");

    /** Makes the document look untouched for longer than the pause, and unloads its session. */
    async function pause() {
      await prisma.documentContent.update({
        where: { documentId },
        data: { updatedAt: new Date(Date.now() - DEFAULT_AUTO_VERSION_IDLE_MS - 60_000) },
      });
      collaborationSessions.documentContentReset(documentId);
    }

    async function autoVersions() {
      return prisma.documentVersion.findMany({
        where: { documentId, kind: "AUTO" },
        select: { versionNumber: true, name: true, content: true, createdById: true },
      });
    }

    // Second session, after a pause: the content before its first edit is kept
    await pause();
    let owner = await connect(ownerId);
    let side = await join(owner, documentId);
    await emitAck(owner, "doc:update", { documentId, update: appendParagraph(side.doc, "second") });
    await emitAck(owner, "doc:update", { documentId, update: appendParagraph(side.doc, "more") });
    await waitFor(async () => (await autoVersions()).length === 1);
    expect(await autoVersions()).toEqual([
      {
        versionNumber: 1,
        name: AUTO_VERSION_NAME,
        content: paragraphJson("first session"),
        createdById: null,
      },
    ]);
    await emitAck(owner, "doc:leave", { documentId });
    // Structural comparison: PostgreSQL JSONB does not keep object key order
    await waitFor(async () =>
      isJsonEqual(
        (await contentRow(documentId))?.content,
        paragraphJson("first session", "second", "more"),
      ),
    );
    owner.disconnect();

    // Third session, after another pause: the AUTO version is replaced, never added to
    await pause();
    owner = await connect(ownerId);
    side = await join(owner, documentId);
    await emitAck(owner, "doc:update", { documentId, update: appendParagraph(side.doc, "third") });
    await waitFor(async () => (await autoVersions())[0]?.versionNumber === 2);

    const autos = await autoVersions();
    expect(autos).toHaveLength(1);
    expect(autos[0]!.content).toEqual(paragraphJson("first session", "second", "more"));
    expect(await prisma.documentVersion.count({ where: { documentId } })).toBe(1);
  }, 60_000);
});

function stateDoc(state: Uint8Array): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return doc;
}
