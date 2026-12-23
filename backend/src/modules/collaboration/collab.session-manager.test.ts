import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import * as Y from "yjs";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import { encodeAwarenessEntries } from "./awareness-codec.js";
import {
  CollaborationSessionManager,
  type CollaborationClient,
  DEFAULT_AUTO_VERSION_IDLE_MS,
  type CollaborationServerEvent,
  type CreateAutoVersion,
  type DocJoinResult,
  type ResolveCollaborationAccess,
} from "./collab.session-manager.js";
import type { PersistStateResult, StoredDocumentState } from "./collab.repository.js";
import { yDocToProseMirrorJson } from "./yjs-prosemirror.js";

// Unit tests: no database, no Socket.IO. Clients are plain objects recording what the server
// sends them; the repository is an in-memory row with the same revision rules as the real one.

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const DOC_ID = "33333333-3333-4333-8333-333333333333";
const DOC_2_ID = "44444444-4444-4444-8444-444444444444";
const DOC_3_ID = "55555555-5555-4555-8555-555555555555";

const ALICE = "aaaaaaaa-0000-4000-8000-000000000001";
const BOB = "bbbbbbbb-0000-4000-8000-000000000002";
const VIEWER = "cccccccc-0000-4000-8000-000000000003";

interface FakeClient extends CollaborationClient {
  sent: { event: CollaborationServerEvent; payload: any }[];
  disconnect(): void;
  eventsNamed(event: CollaborationServerEvent): any[];
}

function makeClient(id: string, userId: string): FakeClient {
  let connected = true;
  const sent: FakeClient["sent"] = [];
  return {
    id,
    userId,
    displayName: `Name of ${userId.slice(0, 8)}`,
    sent,
    isConnected: () => connected,
    send: (event, payload) => {
      sent.push({ event, payload });
    },
    disconnect: () => {
      connected = false;
    },
    eventsNamed: (event) => sent.filter((entry) => entry.event === event).map((e) => e.payload),
  };
}

// ─── In-memory storage and access ────────────────────────────────────────────

interface Row {
  workspaceId: string;
  revision: number;
  content: unknown;
  yjsState: Uint8Array | null;
  updatedAt?: Date;
}

let rows: Map<string, Row>;
let access: Map<string, { workspaceId: string; canEdit: boolean } | null>;
let persistState: ReturnType<typeof vi.fn>;
let loadDocumentState: ReturnType<typeof vi.fn>;
let resolveAccess: ReturnType<typeof vi.fn> & ResolveCollaborationAccess;
let createAutoVersion: Mock<CreateAutoVersion>;

function grant(documentId: string, userId: string, canEdit: boolean, workspaceId = WORKSPACE_ID) {
  access.set(`${documentId}:${userId}`, { workspaceId, canEdit });
}

function revoke(documentId: string, userId: string) {
  access.set(`${documentId}:${userId}`, null);
}

function createRow(documentId: string, row: Partial<Row> = {}) {
  rows.set(documentId, {
    workspaceId: WORKSPACE_ID,
    revision: 1,
    content: {},
    yjsState: null,
    ...row,
  });
}

function makeManager(options: ConstructorParameters<typeof CollaborationSessionManager>[0] = {}) {
  return new CollaborationSessionManager({
    repository: { loadDocumentState, persistState } as any,
    resolveAccess,
    createAutoVersion,
    ...options,
  });
}

// ─── Client-side Yjs helpers ─────────────────────────────────────────────────

function docFrom(update: Uint8Array): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, update);
  return doc;
}

/** Runs `change` on `doc` and returns the update it produced (what a client would send). */
function edit(doc: Y.Doc, change: (fragment: Y.XmlFragment) => void): Uint8Array {
  const updates: Uint8Array[] = [];
  const onUpdate = (update: Uint8Array) => updates.push(update);
  doc.on("update", onUpdate);
  change(doc.getXmlFragment("default"));
  doc.off("update", onUpdate);
  return Y.mergeUpdates(updates);
}

function appendParagraph(doc: Y.Doc, text: string): Uint8Array {
  return edit(doc, (fragment) => {
    const paragraph = new Y.XmlElement("paragraph");
    fragment.insert(fragment.length, [paragraph]);
    const yText = new Y.XmlText();
    paragraph.insert(0, [yText]);
    yText.insert(0, text);
  });
}

function paragraphJson(...texts: string[]) {
  return {
    type: "doc",
    content: texts.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
  };
}

async function joinOk(
  manager: CollaborationSessionManager,
  client: CollaborationClient,
  documentId = DOC_ID,
  stateVector?: Uint8Array,
): Promise<DocJoinResult> {
  const outcome = await manager.join(client, documentId, stateVector);
  if (outcome.status !== "JOINED") {
    throw new Error(`Expected JOINED, got ${outcome.status}`);
  }
  return outcome.data;
}

beforeEach(() => {
  vi.useFakeTimers();
  rows = new Map();
  access = new Map();

  loadDocumentState = vi.fn(async (documentId: string): Promise<StoredDocumentState | null> => {
    const row = rows.get(documentId);
    return row ? { ...row } : null;
  });

  persistState = vi.fn(
    async (
      documentId: string,
      expectedRevision: number,
      yjsState: Uint8Array,
      content: unknown,
    ): Promise<PersistStateResult> => {
      const row = rows.get(documentId);
      if (!row) {
        return { status: "NOT_FOUND" };
      }
      if (row.revision !== expectedRevision) {
        return { status: "CONFLICT", currentRevision: row.revision };
      }
      row.revision += 1;
      row.yjsState = yjsState;
      row.content = content;
      return { status: "SUCCESS", revision: row.revision };
    },
  );

  resolveAccess = vi.fn(async (documentId: string, userId: string) => {
    return access.get(`${documentId}:${userId}`) ?? null;
  }) as typeof resolveAccess;

  createAutoVersion = vi.fn<CreateAutoVersion>(async () => "SUCCESS");
});

afterEach(() => {
  vi.useRealTimers();
});

// =============================================================================

describe("join", () => {
  it("returns NOT_FOUND without loading anything when the user has no access", async () => {
    createRow(DOC_ID);
    const manager = makeManager();

    const outcome = await manager.join(makeClient("s1", ALICE), DOC_ID);

    expect(outcome).toEqual({ status: "NOT_FOUND" });
    expect(loadDocumentState).not.toHaveBeenCalled();
    expect(manager.hasSession(DOC_ID)).toBe(false);
  });

  it("returns NOT_FOUND when the content row is missing", async () => {
    grant(DOC_ID, ALICE, true);
    const manager = makeManager();

    expect(await manager.join(makeClient("s1", ALICE), DOC_ID)).toEqual({ status: "NOT_FOUND" });
  });

  it("returns the full state and the user's edit permission", async () => {
    const source = new Y.Doc();
    appendParagraph(source, "stored");
    createRow(DOC_ID, { yjsState: Y.encodeStateAsUpdate(source), content: paragraphJson("stored") });
    grant(DOC_ID, ALICE, true);
    grant(DOC_ID, VIEWER, false);
    const manager = makeManager();

    const editor = await joinOk(manager, makeClient("s1", ALICE));
    const viewer = await joinOk(manager, makeClient("s2", VIEWER));

    expect(editor.canEdit).toBe(true);
    expect(viewer.canEdit).toBe(false);
    expect(yDocToProseMirrorJson(docFrom(editor.update))).toEqual(paragraphJson("stored"));
    expect(yDocToProseMirrorJson(docFrom(viewer.update))).toEqual(paragraphJson("stored"));
    expect(editor.seed).toBeUndefined();
    expect(editor.awaitingSeed).toBeUndefined();
    // Loaded once, shared by both members
    expect(loadDocumentState).toHaveBeenCalledTimes(1);
    expect(manager.memberCount(DOC_ID)).toBe(2);
  });

  it("with a state vector, sends only what the client is missing", async () => {
    createRow(DOC_ID);
    grant(DOC_ID, ALICE, true);
    grant(DOC_ID, BOB, true);
    const manager = makeManager();
    const alice = makeClient("s1", ALICE);

    const aliceDoc = docFrom((await joinOk(manager, alice)).update);
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "one"));

    // Bob already has "one" locally (e.g. reconnecting), then joins with his state vector
    const bobDoc = new Y.Doc();
    Y.applyUpdate(bobDoc, Y.encodeStateAsUpdate(aliceDoc));
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "two"));

    const joined = await joinOk(manager, makeClient("s2", BOB), DOC_ID, Y.encodeStateVector(bobDoc));
    const full = Y.encodeStateAsUpdate(aliceDoc);
    expect(joined.update.byteLength).toBeLessThan(full.byteLength);

    Y.applyUpdate(bobDoc, joined.update);
    expect(yDocToProseMirrorJson(bobDoc)).toEqual(paragraphJson("one", "two"));
  });

  it("rejects an unreadable state vector", async () => {
    createRow(DOC_ID);
    grant(DOC_ID, ALICE, true);
    const manager = makeManager();

    const outcome = await manager.join(makeClient("s1", ALICE), DOC_ID, new Uint8Array([0xff]));

    expect(outcome).toEqual({ status: "INVALID_STATE_VECTOR" });
  });

  it("limits how many documents one client may have open", async () => {
    for (const id of [DOC_ID, DOC_2_ID, DOC_3_ID]) {
      createRow(id);
      grant(id, ALICE, true);
    }
    const manager = makeManager({ maxDocumentsPerClient: 2 });
    const alice = makeClient("s1", ALICE);

    await joinOk(manager, alice, DOC_ID);
    await joinOk(manager, alice, DOC_2_ID);
    expect(await manager.join(alice, DOC_3_ID)).toEqual({ status: "LIMIT_EXCEEDED" });
    // Re-joining an open document does not count twice
    await joinOk(manager, alice, DOC_ID);
  });

  it("does not register a client that disconnected while the join was loading", async () => {
    createRow(DOC_ID);
    grant(DOC_ID, ALICE, true);
    const manager = makeManager();
    const alice = makeClient("s1", ALICE);
    resolveAccess.mockImplementationOnce(async (documentId: string, userId: string) => {
      alice.disconnect();
      return access.get(`${documentId}:${userId}`) ?? null;
    });

    expect(await manager.join(alice, DOC_ID)).toEqual({ status: "DISCONNECTED" });
    expect(manager.memberCount(DOC_ID)).toBe(0);
  });

  it("re-checks access when a change was reported while the join was reading it", async () => {
    createRow(DOC_ID);
    grant(DOC_ID, BOB, true);
    const manager = makeManager();

    // Bob is demoted after the join read his (old) access but before it registered him
    resolveAccess.mockImplementationOnce(async () => {
      const stale = { workspaceId: WORKSPACE_ID, canEdit: true };
      grant(DOC_ID, BOB, false);
      manager.memberAccessChanged(WORKSPACE_ID, BOB);
      return stale;
    });

    const joined = await joinOk(manager, makeClient("s1", BOB));

    expect(joined.canEdit).toBe(false);
    expect(resolveAccess).toHaveBeenCalledTimes(2);
  });

  it("never registers a member whose membership was revoked while the join was reading", async () => {
    createRow(DOC_ID);
    grant(DOC_ID, BOB, true);
    const manager = makeManager();
    const bob = makeClient("s1", BOB);

    resolveAccess.mockImplementationOnce(async () => {
      const stale = { workspaceId: WORKSPACE_ID, canEdit: true };
      revoke(DOC_ID, BOB);
      manager.membershipRevoked(WORKSPACE_ID, BOB);
      return stale;
    });

    expect(await manager.join(bob, DOC_ID)).toEqual({ status: "NOT_FOUND" });
    expect(manager.memberCount(DOC_ID)).toBe(0);
  });

  it("refuses joins after shutdown started", async () => {
    createRow(DOC_ID);
    grant(DOC_ID, ALICE, true);
    const manager = makeManager();
    await manager.shutdown();

    expect(await manager.join(makeClient("s1", ALICE), DOC_ID)).toEqual({ status: "UNAVAILABLE" });
  });
});

// =============================================================================

describe("updates", () => {
  async function twoEditors() {
    createRow(DOC_ID);
    grant(DOC_ID, ALICE, true);
    grant(DOC_ID, BOB, true);
    const manager = makeManager();
    const alice = makeClient("s1", ALICE);
    const bob = makeClient("s2", BOB);
    const aliceDoc = docFrom((await joinOk(manager, alice)).update);
    const bobDoc = docFrom((await joinOk(manager, bob)).update);
    return { manager, alice, bob, aliceDoc, bobDoc };
  }

  it("relays an editor's change to the other members only, and both converge", async () => {
    const { manager, alice, bob, aliceDoc, bobDoc } = await twoEditors();

    expect(manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "from alice"))).toEqual({
      status: "APPLIED",
    });

    expect(alice.eventsNamed("doc:update")).toHaveLength(0);
    const relayed = bob.eventsNamed("doc:update");
    expect(relayed).toHaveLength(1);
    expect(relayed[0].documentId).toBe(DOC_ID);
    Y.applyUpdate(bobDoc, relayed[0].update);

    manager.applyUpdate(bob, DOC_ID, appendParagraph(bobDoc, "from bob"));
    for (const { update } of alice.eventsNamed("doc:update")) {
      Y.applyUpdate(aliceDoc, update);
    }

    expect(yDocToProseMirrorJson(aliceDoc)).toEqual(paragraphJson("from alice", "from bob"));
    expect(yDocToProseMirrorJson(bobDoc)).toEqual(yDocToProseMirrorJson(aliceDoc));
  });

  it("does not relay an update that changes nothing", async () => {
    const { manager, alice, bob, aliceDoc } = await twoEditors();
    const update = appendParagraph(aliceDoc, "once");
    manager.applyUpdate(alice, DOC_ID, update);
    manager.applyUpdate(alice, DOC_ID, update); // duplicate

    expect(bob.eventsNamed("doc:update")).toHaveLength(1);
  });

  it("refuses updates from viewers and from clients that did not join", async () => {
    createRow(DOC_ID);
    grant(DOC_ID, VIEWER, false);
    const manager = makeManager();
    const viewer = makeClient("s1", VIEWER);
    const viewerDoc = docFrom((await joinOk(manager, viewer)).update);

    expect(manager.applyUpdate(viewer, DOC_ID, appendParagraph(viewerDoc, "x"))).toEqual({
      status: "FORBIDDEN",
    });
    expect(
      manager.applyUpdate(makeClient("s9", ALICE), DOC_ID, appendParagraph(new Y.Doc(), "x")),
    ).toEqual({ status: "NOT_JOINED" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(persistState).not.toHaveBeenCalled();
  });

  it("removes a client that sends an invalid update (doc:closed RESET)", async () => {
    const { manager, alice } = await twoEditors();

    const outcome = manager.applyUpdate(alice, DOC_ID, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));

    expect(outcome).toEqual({ status: "INVALID_UPDATE" });
    expect(alice.eventsNamed("doc:closed")).toEqual([{ documentId: DOC_ID, reason: "RESET" }]);
    expect(manager.memberCount(DOC_ID)).toBe(1);
  });
});

// =============================================================================

describe("persistence", () => {
  async function editorSession(options: ConstructorParameters<typeof CollaborationSessionManager>[0] = {}) {
    createRow(DOC_ID, { revision: 4 });
    grant(DOC_ID, ALICE, true);
    const manager = makeManager(options);
    const alice = makeClient("s1", ALICE);
    const aliceDoc = docFrom((await joinOk(manager, alice)).update);
    return { manager, alice, aliceDoc };
  }

  it("persists the Yjs state and its JSON 2s after the last edit, guarded by the revision", async () => {
    const { manager, alice, aliceDoc } = await editorSession();
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "saved"));

    await vi.advanceTimersByTimeAsync(1_999);
    expect(persistState).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(persistState).toHaveBeenCalledTimes(1);
    const [documentId, expectedRevision, state, content] = persistState.mock.calls[0]!;
    expect(documentId).toBe(DOC_ID);
    expect(expectedRevision).toBe(4);
    expect(content).toEqual(paragraphJson("saved"));
    expect(yDocToProseMirrorJson(docFrom(state))).toEqual(paragraphJson("saved"));

    // The next write expects the revision this one produced
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "again"));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(persistState.mock.calls[1]![1]).toBe(5);
    expect(rows.get(DOC_ID)!.revision).toBe(6);
  });

  it("persists at least every 10s while edits keep coming", async () => {
    const { manager, alice, aliceDoc } = await editorSession();

    for (let second = 0; second < 9; second++) {
      manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, `edit ${second}`));
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(persistState).not.toHaveBeenCalled();

    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "edit 9"));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(persistState).toHaveBeenCalledTimes(1);
  });

  it("persists when the last member leaves, then unloads the session after 30s", async () => {
    const { manager, alice, aliceDoc } = await editorSession();
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "bye"));

    manager.leave(alice.id, DOC_ID);
    await vi.advanceTimersByTimeAsync(0);
    expect(persistState).toHaveBeenCalledTimes(1);
    expect(manager.hasSession(DOC_ID)).toBe(true);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(manager.hasSession(DOC_ID)).toBe(false);
    expect(persistState).toHaveBeenCalledTimes(1);
  });

  it("a member joining within 30s keeps the session (no reload)", async () => {
    const { manager, alice } = await editorSession();
    manager.leaveAll(alice.id);
    await vi.advanceTimersByTimeAsync(20_000);

    await joinOk(manager, makeClient("s2", ALICE));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(manager.hasSession(DOC_ID)).toBe(true);
    expect(loadDocumentState).toHaveBeenCalledTimes(1);
  });

  it("retries a failed write after 5s without losing the changes", async () => {
    const { manager, alice, aliceDoc } = await editorSession();
    persistState.mockRejectedValueOnce(new Error("connection lost"));
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "kept"));

    await vi.advanceTimersByTimeAsync(2_000);
    expect(persistState).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(persistState).toHaveBeenCalledTimes(2);
    expect(rows.get(DOC_ID)!.content).toEqual(paragraphJson("kept"));
  });

  it("a deleted document closes the session (DELETED) and is never written again", async () => {
    const { manager, alice, aliceDoc } = await editorSession();
    rows.delete(DOC_ID);
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "lost"));

    await vi.advanceTimersByTimeAsync(2_000);

    expect(alice.eventsNamed("doc:closed")).toEqual([{ documentId: DOC_ID, reason: "DELETED" }]);
    expect(manager.hasSession(DOC_ID)).toBe(false);
    expect(rows.has(DOC_ID)).toBe(false);
  });

  it("content changed outside the session (revision moved) resets the session instead of overwriting", async () => {
    const { manager, alice, aliceDoc } = await editorSession();
    rows.get(DOC_ID)!.revision = 9;
    rows.get(DOC_ID)!.content = paragraphJson("restored");
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "stale"));

    await vi.advanceTimersByTimeAsync(2_000);

    expect(alice.eventsNamed("doc:closed")).toEqual([{ documentId: DOC_ID, reason: "RESET" }]);
    expect(rows.get(DOC_ID)!.content).toEqual(paragraphJson("restored"));
  });

  it("refuses further edits once the document exceeds the size limit (the state is still saved)", async () => {
    const { manager, alice, aliceDoc } = await editorSession({ maxStateBytes: 64 });
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "x".repeat(200)));
    await vi.advanceTimersByTimeAsync(2_000);

    expect(rows.get(DOC_ID)!.content).toEqual(paragraphJson("x".repeat(200)));
    expect(manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "more"))).toEqual({
      status: "DOCUMENT_TOO_LARGE",
    });
  });

  it("shutdown saves dirty sessions and refuses further edits", async () => {
    const { manager, alice, aliceDoc } = await editorSession();
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "flushed"));

    await manager.shutdown();

    expect(persistState).toHaveBeenCalledTimes(1);
    expect(rows.get(DOC_ID)!.content).toEqual(paragraphJson("flushed"));
    expect(manager.hasSession(DOC_ID)).toBe(false);
    expect(manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "late"))).toEqual({
      status: "UNAVAILABLE",
    });
  });
});

// =============================================================================

describe("seeding a document that was never edited live", () => {
  async function unseeded() {
    createRow(DOC_ID, { content: paragraphJson("from json") });
    grant(DOC_ID, ALICE, true);
    grant(DOC_ID, BOB, true);
    grant(DOC_ID, VIEWER, false);
    return makeManager();
  }

  it("asks exactly one editor to build it; everyone else displays the stored JSON", async () => {
    const manager = await unseeded();

    const viewer = await joinOk(manager, makeClient("s0", VIEWER));
    const alice = await joinOk(manager, makeClient("s1", ALICE));
    const bob = await joinOk(manager, makeClient("s2", BOB));

    expect(viewer).toMatchObject({ awaitingSeed: true, content: paragraphJson("from json") });
    expect(viewer.seed).toBeUndefined();
    expect(alice.seed).toEqual(paragraphJson("from json"));
    expect(alice.awaitingSeed).toBeUndefined();
    expect(bob).toMatchObject({ awaitingSeed: true, content: paragraphJson("from json") });
  });

  it("only the seeding editor may write until the seed arrives; then everyone receives it", async () => {
    const manager = await unseeded();
    const alice = makeClient("s1", ALICE);
    const bob = makeClient("s2", BOB);
    const aliceDoc = docFrom((await joinOk(manager, alice)).update);
    const bobDoc = docFrom((await joinOk(manager, bob)).update);

    expect(manager.applyUpdate(bob, DOC_ID, appendParagraph(bobDoc, "too early"))).toEqual({
      status: "SEED_PENDING",
    });

    // Alice's editor loads the JSON and sends the resulting update
    expect(manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "from json"))).toEqual({
      status: "APPLIED",
    });
    const [relayed] = bob.eventsNamed("doc:update");
    const freshBob = docFrom(relayed.update);
    expect(yDocToProseMirrorJson(freshBob)).toEqual(paragraphJson("from json"));

    // Seeded: Bob may edit now
    expect(manager.applyUpdate(bob, DOC_ID, appendParagraph(freshBob, "bob"))).toEqual({
      status: "APPLIED",
    });
  });

  it("hands the seeding to another editor when the seeding editor leaves first", async () => {
    const manager = await unseeded();
    const alice = makeClient("s1", ALICE);
    const bob = makeClient("s2", BOB);
    await joinOk(manager, alice);
    await joinOk(manager, bob);

    manager.leaveAll(alice.id);

    expect(bob.eventsNamed("doc:seed")).toEqual([
      { documentId: DOC_ID, content: paragraphJson("from json") },
    ]);
    const bobDoc = new Y.Doc();
    expect(manager.applyUpdate(bob, DOC_ID, appendParagraph(bobDoc, "from json"))).toEqual({
      status: "APPLIED",
    });
  });

  it("a document whose stored content is empty needs no seed", async () => {
    createRow(DOC_ID, { content: {} });
    grant(DOC_ID, ALICE, true);
    const manager = makeManager();

    const joined = await joinOk(manager, makeClient("s1", ALICE));

    expect(joined.seed).toBeUndefined();
    expect(joined.awaitingSeed).toBeUndefined();
  });

  it("unreadable stored Yjs state falls back to seeding from the JSON", async () => {
    createRow(DOC_ID, { content: paragraphJson("from json"), yjsState: new Uint8Array([9, 9, 9]) });
    grant(DOC_ID, ALICE, true);
    const manager = makeManager();

    const joined = await joinOk(manager, makeClient("s1", ALICE));

    expect(joined.seed).toEqual(paragraphJson("from json"));
  });
});

// =============================================================================

describe("hooks", () => {
  async function session() {
    createRow(DOC_ID);
    createRow(DOC_2_ID, { workspaceId: OTHER_WORKSPACE_ID });
    grant(DOC_ID, ALICE, true);
    grant(DOC_ID, BOB, true);
    grant(DOC_2_ID, BOB, true, OTHER_WORKSPACE_ID);
    const manager = makeManager();
    const alice = makeClient("s1", ALICE);
    const bob = makeClient("s2", BOB);
    const aliceDoc = docFrom((await joinOk(manager, alice)).update);
    await joinOk(manager, bob);
    await joinOk(manager, bob, DOC_2_ID);
    return { manager, alice, bob, aliceDoc };
  }

  it("documentsDeleted closes the session (DELETED) without writing unsaved edits", async () => {
    const { manager, alice, bob, aliceDoc } = await session();
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "unsaved"));

    manager.documentsDeleted([DOC_ID]);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(alice.eventsNamed("doc:closed")).toEqual([{ documentId: DOC_ID, reason: "DELETED" }]);
    expect(bob.eventsNamed("doc:closed")).toEqual([{ documentId: DOC_ID, reason: "DELETED" }]);
    expect(manager.hasSession(DOC_ID)).toBe(false);
    expect(persistState).not.toHaveBeenCalled();
    // Other documents are unaffected
    expect(manager.hasSession(DOC_2_ID)).toBe(true);
  });

  it("workspaceDeleted closes only that workspace's sessions", async () => {
    const { manager, bob } = await session();

    manager.workspaceDeleted(OTHER_WORKSPACE_ID);

    expect(bob.eventsNamed("doc:closed")).toEqual([{ documentId: DOC_2_ID, reason: "DELETED" }]);
    expect(manager.hasSession(DOC_ID)).toBe(true);
  });

  it("membershipRevoked evicts only that user, only in that workspace", async () => {
    const { manager, alice, bob } = await session();

    manager.membershipRevoked(WORKSPACE_ID, BOB);

    expect(bob.eventsNamed("doc:closed")).toEqual([
      { documentId: DOC_ID, reason: "ACCESS_REVOKED" },
    ]);
    expect(alice.eventsNamed("doc:closed")).toHaveLength(0);
    expect(manager.memberCount(DOC_ID)).toBe(1);
    expect(manager.memberCount(DOC_2_ID)).toBe(1);
  });

  it("memberAccessChanged demotes an editor live (doc:access) and refuses their next edit", async () => {
    const { manager, bob } = await session();
    grant(DOC_ID, BOB, false);

    manager.memberAccessChanged(WORKSPACE_ID, BOB);
    await vi.advanceTimersByTimeAsync(0);

    expect(bob.eventsNamed("doc:access")).toEqual([{ documentId: DOC_ID, canEdit: false }]);
    expect(manager.applyUpdate(bob, DOC_ID, appendParagraph(new Y.Doc(), "x"))).toEqual({
      status: "FORBIDDEN",
    });
  });

  it("memberAccessChanged evicts a user who can no longer see the document", async () => {
    const { manager, bob } = await session();
    revoke(DOC_ID, BOB);

    manager.memberAccessChanged(WORKSPACE_ID, BOB);
    await vi.advanceTimersByTimeAsync(0);

    expect(bob.eventsNamed("doc:closed")).toEqual([
      { documentId: DOC_ID, reason: "ACCESS_REVOKED" },
    ]);
  });

  it("documentContentReset (restore) closes the session with RESET and discards unsaved edits", async () => {
    const { manager, alice, aliceDoc } = await session();
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "unsaved"));

    manager.documentContentReset(DOC_ID);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(alice.eventsNamed("doc:closed")).toEqual([{ documentId: DOC_ID, reason: "RESET" }]);
    expect(persistState).not.toHaveBeenCalled();

    // The next join loads the stored content again
    await joinOk(manager, makeClient("s3", ALICE));
    expect(loadDocumentState).toHaveBeenCalledTimes(3);
  });
});

// =============================================================================

describe("presence (awareness)", () => {
  /** A client's awareness, as TipTap's collaboration caret sets it (with a spoofed identity). */
  function clientPresence(anchor: number): Awareness {
    const awareness = new Awareness(new Y.Doc());
    awareness.setLocalState({
      user: { id: "spoofed-id", name: "Spoofed Name", color: "#ff0000", role: "admin" },
      cursor: { anchor, head: anchor },
    });
    return awareness;
  }

  function presenceUpdate(awareness: Awareness): Uint8Array {
    return encodeAwarenessUpdate(awareness, [awareness.clientID]);
  }

  /** What a receiving client would show after applying the given updates. */
  function statesFrom(updates: Uint8Array[]): Map<number, any> {
    const receiver = new Awareness(new Y.Doc());
    receiver.setLocalState(null);
    for (const update of updates) {
      applyAwarenessUpdate(receiver, update, "server");
    }
    return receiver.getStates();
  }

  async function room() {
    createRow(DOC_ID);
    grant(DOC_ID, ALICE, true);
    grant(DOC_ID, BOB, true);
    grant(DOC_ID, VIEWER, false);
    const manager = makeManager();
    const alice = makeClient("s1", ALICE);
    const bob = makeClient("s2", BOB);
    await joinOk(manager, alice);
    await joinOk(manager, bob);
    return { manager, alice, bob };
  }

  it("relays presence to the others with the authenticated identity (color kept)", async () => {
    const { manager, alice, bob } = await room();
    const alicePresence = clientPresence(5);

    expect(manager.applyAwarenessUpdate(alice, DOC_ID, presenceUpdate(alicePresence))).toEqual({
      status: "APPLIED",
    });

    expect(alice.eventsNamed("awareness:update")).toHaveLength(0);
    const states = statesFrom(bob.eventsNamed("awareness:update").map((e) => e.update));
    expect(states.get(alicePresence.clientID)).toEqual({
      user: { id: ALICE, name: alice.displayName, color: "#ff0000" },
      cursor: { anchor: 5, head: 5 },
    });
  });

  it("a member joining later receives everyone's current presence in the join", async () => {
    const { manager, alice } = await room();
    const alicePresence = clientPresence(3);
    manager.applyAwarenessUpdate(alice, DOC_ID, presenceUpdate(alicePresence));

    const joined = await joinOk(manager, makeClient("s3", VIEWER));

    const states = statesFrom([joined.awareness]);
    expect(states.get(alicePresence.clientID)).toMatchObject({
      user: { id: ALICE },
      cursor: { anchor: 3, head: 3 },
    });
  });

  it("viewers may publish presence too", async () => {
    const { manager, bob } = await room();
    const viewer = makeClient("s3", VIEWER);
    await joinOk(manager, viewer);

    expect(manager.applyAwarenessUpdate(viewer, DOC_ID, presenceUpdate(clientPresence(1)))).toEqual(
      { status: "APPLIED" },
    );
    expect(bob.eventsNamed("awareness:update")).toHaveLength(1);
  });

  it("a connection cannot change another connection's presence", async () => {
    const { manager, alice, bob } = await room();
    const alicePresence = clientPresence(5);
    manager.applyAwarenessUpdate(alice, DOC_ID, presenceUpdate(alicePresence));

    const hijack = encodeAwarenessEntries([
      { clientId: alicePresence.clientID, clock: 99, state: { cursor: { anchor: 0, head: 0 } } },
    ]);
    const remove = encodeAwarenessEntries([
      { clientId: alicePresence.clientID, clock: 99, state: null },
    ]);

    expect(manager.applyAwarenessUpdate(bob, DOC_ID, hijack)).toEqual({ status: "FORBIDDEN" });
    expect(manager.applyAwarenessUpdate(bob, DOC_ID, remove)).toEqual({ status: "FORBIDDEN" });
    expect(alice.eventsNamed("awareness:update")).toHaveLength(0);
  });

  it("refuses malformed updates, non-object states, and clients that did not join", async () => {
    const { manager, alice } = await room();

    expect(manager.applyAwarenessUpdate(alice, DOC_ID, new Uint8Array([7, 1]))).toEqual({
      status: "INVALID_UPDATE",
    });
    expect(
      manager.applyAwarenessUpdate(
        alice,
        DOC_ID,
        encodeAwarenessEntries([{ clientId: 77, clock: 1, state: "not an object" }]),
      ),
    ).toEqual({ status: "INVALID_UPDATE" });
    expect(
      manager.applyAwarenessUpdate(makeClient("s9", ALICE), DOC_ID, presenceUpdate(clientPresence(1))),
    ).toEqual({ status: "NOT_JOINED" });
  });

  it("limits how many presence entries one connection may own", async () => {
    createRow(DOC_ID);
    grant(DOC_ID, ALICE, true);
    const manager = makeManager({ maxAwarenessClientsPerMember: 1 });
    const alice = makeClient("s1", ALICE);
    await joinOk(manager, alice);
    const first = clientPresence(1);

    expect(manager.applyAwarenessUpdate(alice, DOC_ID, presenceUpdate(first))).toEqual({
      status: "APPLIED",
    });
    // Updating the owned entry is fine; a second entry is not
    first.setLocalStateField("cursor", { anchor: 2, head: 2 });
    expect(manager.applyAwarenessUpdate(alice, DOC_ID, presenceUpdate(first))).toEqual({
      status: "APPLIED",
    });
    expect(manager.applyAwarenessUpdate(alice, DOC_ID, presenceUpdate(clientPresence(3)))).toEqual({
      status: "LIMIT_EXCEEDED",
    });
  });

  it("removes a connection's cursor for everyone when it leaves or is evicted", async () => {
    const { manager, alice, bob } = await room();
    const alicePresence = clientPresence(5);
    const bobPresence = clientPresence(8);
    manager.applyAwarenessUpdate(alice, DOC_ID, presenceUpdate(alicePresence));
    manager.applyAwarenessUpdate(bob, DOC_ID, presenceUpdate(bobPresence));

    manager.leaveAll(alice.id);
    let states = statesFrom(bob.eventsNamed("awareness:update").map((e) => e.update));
    expect(states.has(alicePresence.clientID)).toBe(false);

    // Eviction (membership revoked): the viewer sees Bob's cursor disappear
    const viewer = makeClient("s3", VIEWER);
    const joined = await joinOk(manager, viewer);
    expect(statesFrom([joined.awareness]).has(bobPresence.clientID)).toBe(true);
    manager.membershipRevoked(WORKSPACE_ID, BOB);
    states = statesFrom([
      joined.awareness,
      ...viewer.eventsNamed("awareness:update").map((e) => e.update),
    ]);
    expect(states.has(bobPresence.clientID)).toBe(false);
  });

  it("drops presence that is not renewed for 30 seconds", async () => {
    const { manager, alice, bob } = await room();
    const alicePresence = clientPresence(5);
    manager.applyAwarenessUpdate(alice, DOC_ID, presenceUpdate(alicePresence));
    const relayedBefore = bob.eventsNamed("awareness:update").length;

    await vi.advanceTimersByTimeAsync(35_000);

    const updates = bob.eventsNamed("awareness:update").map((e) => e.update);
    expect(updates.length).toBeGreaterThan(relayedBefore);
    expect(statesFrom(updates).has(alicePresence.clientID)).toBe(false);
    // The connection may publish again afterwards (its ownership was released)
    alicePresence.setLocalStateField("cursor", { anchor: 6, head: 6 });
    expect(manager.applyAwarenessUpdate(alice, DOC_ID, presenceUpdate(alicePresence))).toEqual({
      status: "APPLIED",
    });
  });
});

// =============================================================================

describe("live comments", () => {
  it("sends comment changes to every joined member of that document, the author included", async () => {
    createRow(DOC_ID);
    createRow(DOC_2_ID);
    grant(DOC_ID, ALICE, true);
    grant(DOC_ID, VIEWER, false);
    grant(DOC_2_ID, BOB, true);
    const manager = makeManager();
    const alice = makeClient("s1", ALICE);
    const viewer = makeClient("s2", VIEWER);
    const bob = makeClient("s3", BOB);
    await joinOk(manager, alice);
    await joinOk(manager, viewer);
    await joinOk(manager, bob, DOC_2_ID);
    const comment = { id: "comment-1", content: "Looks good" };

    manager.commentChanged(DOC_ID, { type: "created", comment });
    manager.commentChanged(DOC_ID, { type: "updated", comment: { ...comment, content: "Edited" } });
    manager.commentChanged(DOC_ID, { type: "deleted", commentId: "comment-1" });

    for (const client of [alice, viewer]) {
      expect(client.eventsNamed("comment:created")).toEqual([{ documentId: DOC_ID, comment }]);
      expect(client.eventsNamed("comment:updated")).toEqual([
        { documentId: DOC_ID, comment: { ...comment, content: "Edited" } },
      ]);
      expect(client.eventsNamed("comment:deleted")).toEqual([
        { documentId: DOC_ID, commentId: "comment-1" },
      ]);
    }
    // Another document's members hear nothing
    expect(bob.sent.filter((entry) => entry.event.startsWith("comment:"))).toEqual([]);
  });

  it("is a no-op for a document nobody has open", () => {
    const manager = makeManager();
    expect(() =>
      manager.commentChanged(DOC_ID, { type: "deleted", commentId: "comment-1" }),
    ).not.toThrow();
  });
});

describe("live PRD details", () => {
  it("tells every joined member of that PRD, and nobody else, that they changed", async () => {
    createRow(DOC_ID);
    createRow(DOC_2_ID);
    grant(DOC_ID, ALICE, true);
    grant(DOC_ID, VIEWER, false);
    grant(DOC_2_ID, BOB, true);
    const manager = makeManager();
    const alice = makeClient("s1", ALICE);
    const viewer = makeClient("s2", VIEWER);
    const bob = makeClient("s3", BOB);
    await joinOk(manager, alice);
    await joinOk(manager, viewer);
    await joinOk(manager, bob, DOC_2_ID);

    manager.prdChanged(DOC_ID);

    expect(alice.eventsNamed("prd:changed")).toEqual([{ documentId: DOC_ID }]);
    expect(viewer.eventsNamed("prd:changed")).toEqual([{ documentId: DOC_ID }]);
    expect(bob.eventsNamed("prd:changed")).toEqual([]);
  });

  it("does the same for a blog post, a research paper and a resume", async () => {
    createRow(DOC_ID);
    grant(DOC_ID, ALICE, true);
    const manager = makeManager();
    const alice = makeClient("s1", ALICE);
    await joinOk(manager, alice);

    manager.blogChanged(DOC_ID);
    manager.paperChanged(DOC_ID);
    manager.resumeChanged(DOC_ID);

    expect(alice.eventsNamed("blog:changed")).toEqual([{ documentId: DOC_ID }]);
    expect(alice.eventsNamed("paper:changed")).toEqual([{ documentId: DOC_ID }]);
    expect(alice.eventsNamed("resume:changed")).toEqual([{ documentId: DOC_ID }]);
  });
});

// =============================================================================

describe("flushDocument", () => {
  it("saves unsaved edits immediately, without waiting for the debounce", async () => {
    createRow(DOC_ID);
    grant(DOC_ID, ALICE, true);
    const manager = makeManager();
    const alice = makeClient("s1", ALICE);
    const aliceDoc = docFrom((await joinOk(manager, alice)).update);
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "unsaved"));
    expect(persistState).not.toHaveBeenCalled();

    await manager.flushDocument(DOC_ID);

    expect(persistState).toHaveBeenCalledTimes(1);
    expect(rows.get(DOC_ID)!.content).toEqual(paragraphJson("unsaved"));
  });

  it("does nothing without a session, or when nothing changed", async () => {
    createRow(DOC_ID);
    grant(DOC_ID, ALICE, true);
    const manager = makeManager();

    await manager.flushDocument(DOC_ID);
    await joinOk(manager, makeClient("s1", ALICE));
    await manager.flushDocument(DOC_ID);

    expect(persistState).not.toHaveBeenCalled();
  });
});

// =============================================================================

describe("automatic version (first edit after a long pause)", () => {
  const IDLE = DEFAULT_AUTO_VERSION_IDLE_MS;

  /** Encoded Yjs state of a document holding these paragraphs (a document edited live before). */
  function liveState(...texts: string[]): Uint8Array {
    const doc = new Y.Doc();
    for (const text of texts) {
      appendParagraph(doc, text);
    }
    return Y.encodeStateAsUpdate(doc);
  }

  async function openDocument(row: Partial<Row>) {
    createRow(DOC_ID, row);
    grant(DOC_ID, ALICE, true);
    const manager = makeManager();
    const alice = makeClient("s1", ALICE);
    const aliceDoc = docFrom((await joinOk(manager, alice)).update);
    return { manager, alice, aliceDoc };
  }

  it("keeps the content as it was before the first edit after 30 idle minutes, once", async () => {
    const { manager, alice, aliceDoc } = await openDocument({
      content: paragraphJson("old"),
      yjsState: liveState("old"),
      updatedAt: new Date(Date.now() - IDLE - 60_000),
    });

    expect(manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "new"))).toEqual({
      status: "APPLIED",
    });
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "newer"));

    expect(createAutoVersion).toHaveBeenCalledTimes(1);
    expect(createAutoVersion).toHaveBeenCalledWith(DOC_ID, paragraphJson("old"));
  });

  it("takes nothing while editing continues, then one after the next long pause", async () => {
    const { manager, alice, aliceDoc } = await openDocument({
      content: paragraphJson("old"),
      yjsState: liveState("old"),
      updatedAt: new Date(Date.now() - 5 * 60_000),
    });

    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "first"));
    await vi.advanceTimersByTimeAsync(IDLE - 1_000);
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "second"));
    expect(createAutoVersion).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(IDLE);
    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "third"));

    expect(createAutoVersion).toHaveBeenCalledTimes(1);
    expect(createAutoVersion).toHaveBeenCalledWith(
      DOC_ID,
      paragraphJson("old", "first", "second"),
    );
  });

  it("the seed is not an edit: the first real edit after it keeps the seeded content", async () => {
    const { manager, alice, aliceDoc } = await openDocument({
      content: paragraphJson("from json"),
      yjsState: null,
      updatedAt: new Date(Date.now() - IDLE - 60_000),
    });

    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "from json"));
    expect(createAutoVersion).not.toHaveBeenCalled();

    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "edit"));
    expect(createAutoVersion).toHaveBeenCalledWith(DOC_ID, paragraphJson("from json"));
  });

  it("an update that changes nothing is not an edit", async () => {
    const { manager, alice, aliceDoc } = await openDocument({
      content: paragraphJson("old"),
      yjsState: liveState("old"),
      updatedAt: new Date(Date.now() - IDLE - 60_000),
    });

    // Re-sending what the server already has
    manager.applyUpdate(alice, DOC_ID, Y.encodeStateAsUpdate(aliceDoc));
    expect(createAutoVersion).not.toHaveBeenCalled();

    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "real"));
    expect(createAutoVersion).toHaveBeenCalledTimes(1);
  });

  it("an empty document keeps nothing", async () => {
    const { manager, alice, aliceDoc } = await openDocument({
      content: {},
      yjsState: null,
      updatedAt: new Date(Date.now() - IDLE - 60_000),
    });

    manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "first words"));

    expect(createAutoVersion).not.toHaveBeenCalled();
  });

  it("a failure to save it never affects the edit", async () => {
    createAutoVersion.mockRejectedValue(new Error("db down"));
    const { manager, alice, aliceDoc } = await openDocument({
      content: paragraphJson("old"),
      yjsState: liveState("old"),
      updatedAt: new Date(Date.now() - IDLE - 60_000),
    });

    expect(manager.applyUpdate(alice, DOC_ID, appendParagraph(aliceDoc, "new"))).toEqual({
      status: "APPLIED",
    });
    await vi.advanceTimersByTimeAsync(5_000);

    expect(createAutoVersion).toHaveBeenCalledTimes(1);
    expect(rows.get(DOC_ID)!.content).toEqual(paragraphJson("old", "new"));
  });
});
