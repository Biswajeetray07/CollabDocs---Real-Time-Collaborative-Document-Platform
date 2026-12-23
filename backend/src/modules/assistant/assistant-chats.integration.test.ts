import { randomUUID } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../../lib/prisma.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { assistantChatRepository, type ChatOwner } from "./assistant-chats.repository.js";
import type { SaveAssistantChatInput } from "./assistant.validator.js";

// Saved assistant chats against real PostgreSQL (the test branch): who can read them, saves from
// two tabs, and text PostgreSQL would refuse. Everything created here is removed again.

const TEST_PREFIX = "integ-assistant-chats-";

let ann: ChatOwner;
let bob: ChatOwner;

async function createUser(label: string): Promise<string> {
  const user = await prisma.user.create({
    data: {
      email: `${TEST_PREFIX}${label}-${randomUUID()}@test.local`,
      passwordHash: "$2b$10$placeholder_hash_for_integration_tests",
    },
  });
  return user.id;
}

const chat = (content: string, revision = 0): SaveAssistantChatInput => ({
  title: content.slice(0, 50),
  messages: [{ id: "m1", role: "user", content }],
  revision,
});

async function cleanUp(): Promise<void> {
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

beforeAll(async () => {
  assertTestDatabaseSafety();
  await cleanUp();
  const workspace = await prisma.workspace.create({ data: { name: `${TEST_PREFIX}ws` } });
  ann = { workspaceId: workspace.id, userId: await createUser("ann") };
  bob = { workspaceId: workspace.id, userId: await createUser("bob") };
}, 60_000);

afterAll(cleanUp, 60_000);

describe("Saved assistant chats (real database)", () => {
  it("keeps a chat for its own user only", async () => {
    const id = randomUUID();
    expect(await assistantChatRepository.save(id, ann, chat("Ann's question"))).toBe(1);

    expect(await assistantChatRepository.find(id, ann)).toEqual({
      id,
      title: "Ann's question",
      messages: [{ id: "m1", role: "user", content: "Ann's question" }],
      revision: 1,
    });
    expect((await assistantChatRepository.list(ann)).map((item) => item.id)).toContain(id);

    expect(await assistantChatRepository.find(id, bob)).toBeNull();
    expect(await assistantChatRepository.list(bob)).toEqual([]);
    expect(await assistantChatRepository.save(id, bob, chat("Bob's", 0))).toBeNull();
    expect(await assistantChatRepository.save(id, bob, chat("Bob's", 1))).toBeNull();
    await assistantChatRepository.remove(id, bob);
    expect((await assistantChatRepository.find(id, ann))?.title).toBe("Ann's question");
  }, 30_000);

  it("refuses a save based on an older one, and a save of a deleted chat", async () => {
    const id = randomUUID();
    await assistantChatRepository.save(id, ann, chat("First"));

    expect(await assistantChatRepository.save(id, ann, chat("From one tab", 1))).toBe(2);
    expect(await assistantChatRepository.save(id, ann, chat("From another tab", 1))).toBeNull();
    expect((await assistantChatRepository.find(id, ann))?.title).toBe("From one tab");

    await assistantChatRepository.remove(id, ann);
    expect(await assistantChatRepository.find(id, ann)).toBeNull();
    expect(await assistantChatRepository.save(id, ann, chat("Too late", 2))).toBeNull();
  }, 30_000);

  it("saves text with characters PostgreSQL does not accept", async () => {
    const id = randomUUID();
    const halfEmoji = "👍".slice(0, 1);

    await assistantChatRepository.save(id, ann, chat(`From\0 a PDF 👍 cut ${halfEmoji}`));

    const saved = await assistantChatRepository.find(id, ann);
    expect(saved?.title).toBe("From a PDF 👍 cut ");
    expect(saved?.messages).toEqual([{ id: "m1", role: "user", content: "From a PDF 👍 cut " }]);
  }, 30_000);
});
