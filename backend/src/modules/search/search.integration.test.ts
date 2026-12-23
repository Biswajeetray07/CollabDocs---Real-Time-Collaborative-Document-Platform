import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { signAccessToken } from "../../lib/jwt.js";
import { documentRepository } from "../documents/document.repository.js";

// ---------------------------------------------------------------------------
// Search end to end: real HTTP app, real PostgreSQL (the test branch, guarded by
// assertTestDatabaseSafety). Nothing is mocked. Users are created fresh, so a global search
// sees only these fixtures. afterAll removes them (workspace cascade + users by email prefix).
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-search-";
const TEST_PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

let server: http.Server;
let baseUrl: string;

let searcherId: string;
let outsiderId: string;
let alphaId: string;
let betaId: string;
let hiddenId: string;

const docs: Record<string, string> = {};
let archiveFolderId: string;

// ─── Fixtures ────────────────────────────────────────────────────────────────

type TextNode = { text: string; bold?: boolean };

/** ProseMirror JSON with one paragraph per argument; each paragraph is a list of text nodes. */
function proseMirror(...paragraphs: TextNode[][]) {
  return {
    type: "doc",
    content: paragraphs.map((nodes) => ({
      type: "paragraph",
      content: nodes.map((node) => ({
        type: "text",
        text: node.text,
        ...(node.bold ? { marks: [{ type: "bold" }] } : {}),
      })),
    })),
  };
}

async function createUser(label: string): Promise<string> {
  const user = await prisma.user.create({
    data: {
      email: `${TEST_PREFIX}${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`,
      passwordHash: TEST_PASSWORD_HASH,
      name: `Search ${label}`,
    },
  });
  return user.id;
}

async function createWorkspace(label: string, memberIds: string[]): Promise<string> {
  const workspace = await prisma.workspace.create({ data: { name: `${TEST_PREFIX}${label}` } });
  await prisma.workspaceMembership.createMany({
    data: memberIds.map((userId) => ({ workspaceId: workspace.id, userId, role: "OWNER" as const })),
  });
  return workspace.id;
}

async function createDocument(
  workspaceId: string,
  ownerId: string,
  name: string,
  content: object = {},
): Promise<string> {
  const document = await documentRepository.create({ workspaceId, name, createdById: ownerId });
  await prisma.documentContent.update({ where: { documentId: document.id }, data: { content } });
  return document.id;
}

// ─── HTTP helpers ────────────────────────────────────────────────────────────

async function search(userId: string, path: string, q: string, extra = "") {
  const res = await fetch(`${baseUrl}${path}?q=${encodeURIComponent(q)}${extra}`, {
    headers: { Authorization: `Bearer ${signAccessToken({ userId })}` },
  });
  return { status: res.status, body: await res.json() };
}

const searchAll = (userId: string, q: string, extra = "") =>
  search(userId, "/api/search", q, extra);
const searchIn = (userId: string, workspaceId: string, q: string, extra = "") =>
  search(userId, `/api/workspaces/${workspaceId}/search`, q, extra);

// ─── Setup / teardown ────────────────────────────────────────────────────────

beforeAll(async () => {
  assertTestDatabaseSafety();

  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });

  searcherId = await createUser("searcher");
  outsiderId = await createUser("outsider");

  alphaId = await createWorkspace("alpha", [searcherId]);
  betaId = await createWorkspace("beta", [searcherId]);
  hiddenId = await createWorkspace("hidden", [outsiderId]);

  docs.roadmapTitle = await createDocument(alphaId, searcherId, "Quarterly Roadmap");
  docs.notes = await createDocument(
    alphaId,
    searcherId,
    "Notes",
    proseMirror([{ text: "We will ship the new roadmap next quarter." }]),
  );
  docs.greeting = await createDocument(
    alphaId,
    searcherId,
    "Greeting",
    proseMirror([{ text: "Hello " }, { text: "world", bold: true }, { text: ", and welcome." }]),
  );
  docs.percent = await createDocument(
    alphaId,
    searcherId,
    "Progress",
    proseMirror([{ text: "The migration is 100% complete." }]),
  );
  docs.plainNumbers = await createDocument(
    alphaId,
    searcherId,
    "Inventory",
    proseMirror([{ text: "We counted 1000 items in stock." }]),
  );
  docs.long = await createDocument(
    alphaId,
    searcherId,
    "Long read",
    proseMirror([{ text: `${"lorem ipsum ".repeat(20)}needle${" dolor sit".repeat(20)}` }]),
  );
  docs.board = await createDocument(alphaId, searcherId, "Learning path", {
    type: "doc",
    content: [
      {
        type: "topic",
        attrs: {
          id: "t1",
          title: "Kubernetes basics",
          description: "Pods and deployments",
          status: "IN_PROGRESS",
          links: [],
          x: 0,
          y: 0,
        },
      },
      { type: "connection", attrs: { id: "c1", source: "t1", target: "t2" } },
      { type: "note", attrs: { id: "n1", text: "Ask Priya", color: "AMBER", x: 0, y: 0 } },
      { type: "section" },
    ],
  });
  docs.resume = await createDocument(alphaId, searcherId, "Asha", {
    type: "doc",
    content: [
      {
        type: "resumeEntry",
        attrs: { organisation: "Zephyr Labs", place: "", dates: "2022 – 2024" },
        content: [{ type: "text", text: "Backend engineer" }],
      },
    ],
  });
  // Name ranking fixtures (names only, no text)
  docs.repair = await createDocument(alphaId, searcherId, "Repair notes");
  docs.balloon = await createDocument(alphaId, searcherId, "Hot air balloon");
  docs.airline = await createDocument(alphaId, searcherId, "Airline launch");
  docs.air = await createDocument(alphaId, searcherId, "Air");
  docs.betaRoadmap = await createDocument(betaId, searcherId, "Roadmap Beta");
  docs.hiddenRoadmap = await createDocument(hiddenId, outsiderId, "Secret Roadmap");

  const folder = await prisma.folder.create({
    data: { workspaceId: alphaId, name: "Roadmap Archive", createdById: searcherId },
  });
  archiveFolderId = folder.id;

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
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}, 60_000);

// =============================================================================

describe("Search (real database)", () => {
  it("global search covers all the user's workspaces, never others, name matches first", async () => {
    const { status, body } = await searchAll(searcherId, "ROADMAP");

    expect(status).toBe(200);
    const ids = body.data.documents.map((d: any) => d.id);
    expect(ids).toHaveLength(3);
    expect(ids.slice(0, 2).sort()).toEqual([docs.roadmapTitle, docs.betaRoadmap].sort());
    expect(ids[2]).toBe(docs.notes);
    expect(ids).not.toContain(docs.hiddenRoadmap);

    const beta = body.data.documents.find((d: any) => d.id === docs.betaRoadmap);
    expect(beta).toMatchObject({
      type: "DOCUMENT",
      workspaceId: betaId,
      workspaceName: `${TEST_PREFIX}beta`,
      matchedIn: ["name"],
      snippet: null,
    });

    const notes = body.data.documents[2];
    expect(notes.matchedIn).toEqual(["content"]);
    expect(notes.snippet).toBe("We will ship the new roadmap next quarter.");

    expect(body.data.folders).toEqual([
      expect.objectContaining({ id: archiveFolderId, name: "Roadmap Archive", workspaceId: alphaId }),
    ]);
  }, 30_000);

  it("workspace search returns only that workspace", async () => {
    const { status, body } = await searchIn(searcherId, alphaId, "roadmap");

    expect(status).toBe(200);
    expect(body.data.documents.map((d: any) => d.id).sort()).toEqual(
      [docs.roadmapTitle, docs.notes].sort(),
    );
    expect(body.data.folders.map((f: any) => f.id)).toEqual([archiveFolderId]);
  }, 30_000);

  it("workspace search by a non-member returns 404 Workspace not found", async () => {
    const { status, body } = await searchIn(searcherId, hiddenId, "roadmap");

    expect(status).toBe(404);
    expect(body.error.message).toBe("Workspace not found");
  }, 30_000);

  it("matches words split by formatting", async () => {
    const { body } = await searchAll(searcherId, "hello world");

    expect(body.data.documents.map((d: any) => d.id)).toEqual([docs.greeting]);
    expect(body.data.documents[0].snippet).toBe("Hello world, and welcome.");
  }, 30_000);

  it("finds a resume by its companies as well as its text", async () => {
    for (const q of ["zephyr", "backend engineer"]) {
      const { body } = await searchAll(searcherId, q);
      expect(body.data.documents.map((d: any) => d.id)).toEqual([docs.resume]);
      // The company and the title are two words, not one.
      expect(body.data.documents[0].snippet).toMatch(/Zephyr Labs .*\bBackend engineer/);
    }
  }, 60_000);

  it("finds a roadmap by what is written on its board, not by its settings", async () => {
    for (const q of ["kubernetes", "deployments", "ask priya"]) {
      const { body } = await searchAll(searcherId, q);
      expect(body.data.documents.map((d: any) => d.id)).toEqual([docs.board]);
      expect(body.data.documents[0].snippet.toLowerCase()).toContain(q);
    }
    for (const q of ["IN_PROGRESS", "connection", "AMBER"]) {
      const { body } = await searchAll(searcherId, q);
      expect(body.data.documents).toEqual([]);
    }
  }, 60_000);

  it("never matches JSON structure (node types and keys)", async () => {
    for (const q of ["paragraph", "marks", "bold"]) {
      const { body } = await searchAll(searcherId, q);
      expect(body.data.documents).toEqual([]);
    }
  }, 30_000);

  it("treats % and _ in the query literally", async () => {
    const percent = await searchAll(searcherId, "0%");
    expect(percent.body.data.documents.map((d: any) => d.id)).toEqual([docs.percent]);

    const underscore = await searchAll(searcherId, "e_");
    expect(underscore.body.data.documents).toEqual([]);
  }, 30_000);

  it("in=name matches names only (never document text)", async () => {
    const { status, body } = await searchAll(searcherId, "roadmap", "&in=name");

    expect(status).toBe(200);
    const ids = body.data.documents.map((d: any) => d.id);
    expect(ids.sort()).toEqual([docs.roadmapTitle, docs.betaRoadmap].sort());
    expect(ids).not.toContain(docs.notes); // "roadmap" is only in its text
    expect(body.data.documents[0]).toMatchObject({ matchedIn: ["name"], snippet: null });
    expect(body.data.folders.map((f: any) => f.id)).toEqual([archiveFolderId]);

    const textOnly = await searchAll(searcherId, "needle", "&in=name");
    expect(textOnly.body.data.documents).toEqual([]);
  }, 30_000);

  it("in=name ranks exact, then starts-with, then word start, then anywhere", async () => {
    const { body } = await searchIn(searcherId, alphaId, "AIR", "&in=name");

    expect(body.data.documents.map((d: any) => d.name)).toEqual([
      "Air",
      "Airline launch",
      "Hot air balloon",
      "Repair notes",
    ]);
  }, 30_000);

  it("in=name still treats % and _ literally", async () => {
    // Unescaped, "e_" would match "Repair notes" ("e" + any character).
    for (const q of ["0%", "e_"]) {
      const { status, body } = await searchAll(searcherId, q, "&in=name");
      expect(status).toBe(200);
      expect(body.data.documents).toEqual([]);
    }
  }, 30_000);

  it("cuts long text around the match and marks the cuts", async () => {
    const { body } = await searchAll(searcherId, "needle");

    const snippet: string = body.data.documents[0].snippet;
    expect(body.data.documents[0].id).toBe(docs.long);
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
    expect(snippet).toContain("needle");
    expect(snippet.length).toBeLessThanOrEqual(2 + 60 + "needle".length + 60);
  }, 30_000);
});
