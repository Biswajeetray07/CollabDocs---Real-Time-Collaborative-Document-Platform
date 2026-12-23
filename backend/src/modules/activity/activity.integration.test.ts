import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { signAccessToken } from "../../lib/jwt.js";
import { registerActivitySink } from "./activity.recorder.js";
import { activityService } from "./activity.service.js";
import { runActivityRetention } from "./activity.retention.js";

// ---------------------------------------------------------------------------
// Activity feed end to end: real HTTP app, real PostgreSQL (the test branch, guarded by
// assertTestDatabaseSafety). The real sink is installed exactly as server.ts does. Each change
// is made through its real endpoint, then the feed is read back. Tests run in order and share
// state. afterAll removes the fixtures (workspace cascade + users by email prefix).
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-activity-";
const TEST_PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";
const DAY_MS = 24 * 60 * 60 * 1000;

let server: http.Server;
let baseUrl: string;
let unregisterSink: () => void;

const users: Record<string, { id: string; email: string; name: string }> = {};
let workWorkspaceId: string;
let peopleWorkspaceId: string;

// ─── Fixtures ────────────────────────────────────────────────────────────────

async function createUser(label: string) {
  const name = `Activity ${label}`;
  const user = await prisma.user.create({
    data: {
      email: `${TEST_PREFIX}${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`,
      passwordHash: TEST_PASSWORD_HASH,
      name,
      isEmailVerified: true,
    },
  });
  users[label] = { id: user.id, email: user.email, name };
}

async function createWorkspace(
  label: string,
  members: Array<[string, "OWNER" | "ADMIN" | "EDITOR" | "VIEWER"]>,
): Promise<string> {
  const workspace = await prisma.workspace.create({ data: { name: `${TEST_PREFIX}${label}` } });
  await prisma.workspaceMembership.createMany({
    data: members.map(([userLabel, role]) => ({
      workspaceId: workspace.id,
      userId: users[userLabel].id,
      role,
    })),
  });
  return workspace.id;
}

// ─── HTTP helpers ────────────────────────────────────────────────────────────

async function api(method: string, path: string, userLabel: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${signAccessToken({ userId: users[userLabel].id })}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/** Makes a change that must succeed; returns the response data. */
async function ok(method: string, path: string, userLabel: string, body?: unknown) {
  const res = await api(method, path, userLabel, body);
  expect(res.status, `${method} ${path} -> ${JSON.stringify(res.body)}`).toBeLessThan(300);
  return res.body?.data;
}

async function feed(workspaceId: string, userLabel: string, query = "?limit=50") {
  return api("GET", `/api/workspaces/${workspaceId}/activity${query}`, userLabel);
}

/** The feed, oldest first, for asserting the order of events. */
async function feedOldestFirst(workspaceId: string, userLabel: string) {
  const { status, body } = await feed(workspaceId, userLabel);
  expect(status).toBe(200);
  return [...body.data.items].reverse();
}

// ─── Setup / teardown ────────────────────────────────────────────────────────

beforeAll(async () => {
  assertTestDatabaseSafety();

  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });

  for (const label of ["owner", "editor", "viewer", "outsider", "joiner", "leaver", "heir"]) {
    await createUser(label);
  }

  workWorkspaceId = await createWorkspace("work", [
    ["owner", "OWNER"],
    ["editor", "EDITOR"],
    ["viewer", "VIEWER"],
  ]);
  peopleWorkspaceId = await createWorkspace("people", [
    ["owner", "OWNER"],
    ["leaver", "VIEWER"],
    ["heir", "EDITOR"],
  ]);

  unregisterSink = registerActivitySink(activityService);

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const address = server.address();
      if (typeof address === "object" && address !== null) {
        baseUrl = `http://127.0.0.1:${address.port}`;
      }
      resolve();
    });
  });
}, 60_000);

afterAll(async () => {
  unregisterSink?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}, 60_000);

// =============================================================================

describe("Activity feed (real database)", () => {
  let specsId: string;
  let archiveId: string;
  let documentId: string;

  it("records document, folder, version and comment changes, newest first", async () => {
    const w = `/api/workspaces/${workWorkspaceId}`;

    specsId = (await ok("POST", `${w}/folders`, "owner", { name: "Specs" })).id;
    archiveId = (await ok("POST", `${w}/folders`, "owner", { name: "Archive" })).id;
    documentId = (await ok("POST", `${w}/documents`, "owner", { name: "Plan", folderId: specsId })).id;
    await ok("PATCH", `${w}/documents/${documentId}`, "owner", { name: "Plan v2" });
    await ok("PATCH", `${w}/documents/${documentId}`, "owner", { name: "Plan v2" }); // unchanged: no event
    await ok("PATCH", `${w}/documents/${documentId}/move`, "owner", { folderId: archiveId });
    await ok("PATCH", `${w}/folders/${specsId}`, "owner", { name: "Specs 2" });
    await ok("PATCH", `${w}/folders/${specsId}/move`, "owner", { parentFolderId: archiveId });
    await ok("POST", `/api/documents/${documentId}/versions`, "editor", {});
    await ok("POST", `/api/documents/${documentId}/versions/1/restore`, "owner", {});
    await ok("POST", "/api/comments", "editor", {
      content: "Looks good to me",
      targetType: "DOCUMENT",
      targetId: documentId,
    });
    await ok("DELETE", `${w}/documents/${documentId}`, "owner");
    await ok("DELETE", `${w}/folders/${archiveId}`, "owner");

    // Any member may read the feed, including a viewer
    const events = await feedOldestFirst(workWorkspaceId, "viewer");

    expect(events.map((e: any) => e.type)).toEqual([
      "FOLDER_CREATED",
      "FOLDER_CREATED",
      "DOCUMENT_CREATED",
      "DOCUMENT_RENAMED",
      "DOCUMENT_MOVED",
      "FOLDER_RENAMED",
      "FOLDER_MOVED",
      "VERSION_SAVED",
      "VERSION_RESTORED",
      "COMMENT_ADDED",
      "DOCUMENT_DELETED",
      "FOLDER_DELETED",
    ]);
    const [, , created, renamed, moved, folderRenamed, folderMoved, saved, restored, commented, deleted, folderDeleted] =
      events;

    const owner = { id: users.owner.id, name: users.owner.name };
    const editor = { id: users.editor.id, name: users.editor.name };

    // The document and folders are gone: links are cleared, the names stay readable
    expect(created).toMatchObject({
      actor: owner,
      subjectUser: null,
      documentId: null,
      folderId: null,
      data: { documentName: "Plan", folderName: "Specs" },
    });
    expect(renamed.data).toMatchObject({ oldName: "Plan", newName: "Plan v2", documentName: "Plan v2" });
    expect(moved.data).toMatchObject({
      documentName: "Plan v2",
      fromFolderId: specsId,
      toFolderId: archiveId,
      toFolderName: "Archive",
    });
    expect(folderRenamed.data).toMatchObject({ oldName: "Specs", newName: "Specs 2", folderName: "Specs 2" });
    expect(folderMoved.data).toMatchObject({
      folderName: "Specs 2",
      fromParentFolderId: null,
      toParentFolderId: archiveId,
    });
    expect(saved).toMatchObject({ actor: editor, data: { versionNumber: 1, documentName: "Plan v2" } });
    expect(restored).toMatchObject({ actor: owner, data: { restoredFromVersion: 1 } });
    expect(typeof restored.data.versionNumber).toBe("number");
    expect(commented).toMatchObject({
      actor: editor,
      data: { excerpt: "Looks good to me", documentName: "Plan v2" },
    });
    expect(typeof commented.data.commentId).toBe("string");
    // A new conversation is its own thread
    expect(commented.data.threadId).toBe(commented.data.commentId);
    expect(deleted).toMatchObject({ actor: owner, data: { documentId, documentName: "Plan v2" } });
    expect(folderDeleted).toMatchObject({
      actor: owner,
      data: { folderId: archiveId, folderName: "Archive", documentCount: 0 },
    });
  }, 120_000);

  it("pages with the cursor, with no gaps or repeats", async () => {
    const all = await feed(workWorkspaceId, "owner");
    const allIds = all.body.data.items.map((e: any) => e.id);

    const seen: string[] = [];
    let query = "?limit=5";
    for (let i = 0; i < 10; i += 1) {
      const { status, body } = await feed(workWorkspaceId, "owner", query);
      expect(status).toBe(200);
      seen.push(...body.data.items.map((e: any) => e.id));
      if (!body.data.hasMore) {
        expect(body.data.nextCursor).toBeNull();
        break;
      }
      expect(body.data.items).toHaveLength(5);
      query = `?limit=5&cursor=${encodeURIComponent(body.data.nextCursor)}`;
    }

    expect(seen).toEqual(allIds);
  }, 60_000);

  it("returns 404 Workspace not found to a non-member", async () => {
    const { status, body } = await feed(workWorkspaceId, "outsider");

    expect(status).toBe(404);
    expect(body.error.message).toBe("Workspace not found");
  }, 30_000);

  it("records joins, role changes, removals, leaving and ownership transfer", async () => {
    const w = `/api/workspaces/${peopleWorkspaceId}`;

    const invitation = await prisma.workspaceInvitation.create({
      data: {
        workspaceId: peopleWorkspaceId,
        inviterId: users.owner.id,
        inviteeId: users.joiner.id,
        inviteeEmail: users.joiner.email,
        role: "VIEWER",
        expiresAt: new Date(Date.now() + 7 * DAY_MS),
      },
    });
    await ok("PATCH", `/api/invitations/${invitation.id}/respond`, "joiner", { status: "ACCEPTED" });
    await ok("PATCH", `${w}/members/${users.joiner.id}`, "owner", { role: "EDITOR" });
    await ok("PATCH", `${w}/members/${users.joiner.id}`, "owner", { role: "EDITOR" }); // unchanged: no event
    await ok("DELETE", `${w}/members/${users.joiner.id}`, "owner");
    await ok("DELETE", `${w}/membership`, "leaver");
    await ok("POST", `${w}/transfer-ownership`, "owner", { userId: users.heir.id });

    // The previous owner is now an ADMIN and still sees the feed
    const events = await feedOldestFirst(peopleWorkspaceId, "owner");

    const person = (label: string) => ({ id: users[label].id, name: users[label].name });
    expect(events.map((e: any) => e.type)).toEqual([
      "MEMBER_JOINED",
      "MEMBER_ROLE_CHANGED",
      "MEMBER_REMOVED",
      "MEMBER_LEFT",
      "OWNERSHIP_TRANSFERRED",
    ]);
    expect(events[0]).toMatchObject({
      actor: person("joiner"),
      subjectUser: person("joiner"),
      data: { role: "VIEWER", invitedById: users.owner.id },
    });
    expect(events[1]).toMatchObject({
      actor: person("owner"),
      subjectUser: person("joiner"),
      data: { role: "EDITOR", previousRole: "VIEWER" },
    });
    expect(events[2]).toMatchObject({
      actor: person("owner"),
      subjectUser: person("joiner"),
      data: { role: "EDITOR" },
    });
    expect(events[3]).toMatchObject({
      actor: person("leaver"),
      subjectUser: person("leaver"),
      data: { role: "VIEWER" },
    });
    expect(events[4]).toMatchObject({
      actor: person("owner"),
      subjectUser: person("heir"),
      data: { previousRole: "EDITOR" },
    });
  }, 120_000);

  it("shows a deleted account as a null actor, keeping the event", async () => {
    await prisma.user.delete({ where: { id: users.leaver.id } });

    const events = await feedOldestFirst(peopleWorkspaceId, "heir");
    const left = events.find((e: any) => e.type === "MEMBER_LEFT");

    expect(left).toMatchObject({ actor: null, subjectUser: null, data: { role: "VIEWER" } });
  }, 30_000);

  it("retention deletes events older than 60 days and keeps newer ones", async () => {
    const now = new Date();
    const old = await prisma.activityEvent.create({
      data: {
        workspaceId: workWorkspaceId,
        actorId: users.owner.id,
        type: "FOLDER_CREATED",
        data: { folderName: "Ancient" },
        createdAt: new Date(now.getTime() - 61 * DAY_MS),
      },
    });
    const recent = await prisma.activityEvent.create({
      data: {
        workspaceId: workWorkspaceId,
        actorId: users.owner.id,
        type: "FOLDER_CREATED",
        data: { folderName: "Recent" },
        createdAt: new Date(now.getTime() - 59 * DAY_MS),
      },
    });

    const deleted = await runActivityRetention(now);

    expect(deleted).toBeGreaterThanOrEqual(1);
    expect(await prisma.activityEvent.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await prisma.activityEvent.findUnique({ where: { id: recent.id } })).not.toBeNull();
  }, 30_000);
});
