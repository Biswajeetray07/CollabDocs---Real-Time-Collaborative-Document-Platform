import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../errors/app.error.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import { documentRepository } from "../documents/document.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { notificationService } from "../notifications/notification.service.js";
import { blogRepository, type BlogPostRecord } from "./blog.repository.js";
import { BlogService } from "./blog.service.js";
import { createSlug } from "./blog.slug.js";
import { publicPostParamsSchema, updateBlogSchema } from "./blog.validator.js";

// Who may read, change and publish a post, what readers get, and what is accepted. No database.

vi.mock("../../lib/prisma.js", () => {
  const client = { $transaction: vi.fn(async (run: (tx: unknown) => unknown) => run({})) };
  return { prisma: client, default: client };
});
vi.mock("../document-access/document-access.service.js", () => ({
  documentAccessService: { resolveDocumentAccess: vi.fn() },
}));
vi.mock("../documents/document.repository.js", () => ({
  documentRepository: { findById: vi.fn(), lockForContentWrite: vi.fn(async () => true) },
}));
vi.mock("../memberships/membership.repository.js", () => ({
  membershipRepository: { findMembership: vi.fn() },
}));
vi.mock("../notifications/notification.service.js", () => ({
  notificationService: { createNotifications: vi.fn(async () => []) },
}));
vi.mock("../notifications/notification.socket-emitter.js", () => ({
  notificationSocketEmitter: { emitNotificationsCreated: vi.fn() },
}));
vi.mock("../prd/prd.repository.js", () => ({
  prdRepository: { findApproverIds: vi.fn(async () => ["admin", "owner"]) },
}));
vi.mock("../collaboration/collab.hooks.js", () => ({
  collaborationHooks: { blogChanged: vi.fn(), flushDocument: vi.fn(async () => {}) },
}));
vi.mock("./blog.repository.js", () => ({
  blogRepository: {
    find: vi.fn(),
    save: vi.fn(),
    findContent: vi.fn(),
    findContentRevision: vi.fn(),
    publish: vi.fn(),
    unpublish: vi.fn(),
    findPublishedContent: vi.fn(),
    confirmPublishedRevision: vi.fn(),
    findPublic: vi.fn(),
  },
}));

const service = new BlogService();

const text = (value: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: value }] }],
});

const draft: BlogPostRecord = {
  id: "d1",
  workspaceId: "w1",
  name: "Why we moved",
  createdById: "author",
  createdBy: { name: "Asha" },
  workspace: { name: "Team" },
  blogDetails: {
    summary: "Half the load time",
    tags: ["Postgres"],
    slug: null,
    publishRequestedAt: null,
    publishRequestedById: null,
    publishRequestedBy: null,
  },
  publishedPost: null,
};
const published: BlogPostRecord = {
  ...draft,
  blogDetails: { ...draft.blogDetails!, slug: "why-we-moved-3f9a1c2b" },
  publishedPost: {
    title: "Why we moved",
    summary: "Half the load time",
    tags: ["Postgres"],
    contentRevision: 7,
    publishedAt: new Date("2026-12-20T10:00:00.000Z"),
    updatedAt: new Date("2026-12-20T10:00:00.000Z"),
    publishedBy: { name: null, email: "admin@example.com" },
  },
};

function as(role: "admin" | "editor" | "viewer") {
  vi.mocked(documentAccessService.resolveDocumentAccess).mockResolvedValue({
    canRead: true,
    canEdit: role !== "viewer",
    canManageAccess: role === "admin",
  } as never);
}

/** The stored post and its current text. */
function stored(post: BlogPostRecord, content: unknown = text("Hello"), revision = 7) {
  vi.mocked(blogRepository.find).mockResolvedValue(post);
  vi.mocked(blogRepository.findContent).mockResolvedValue({ content, revision });
  vi.mocked(blogRepository.findContentRevision).mockResolvedValue(revision);
}

/** Who was notified, and of what. */
const notified = () =>
  vi
    .mocked(notificationService.createNotifications)
    .mock.calls.flatMap(([, inputs]) => inputs.map((input) => [input.eventType, input.recipientId]));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(documentRepository.findById).mockResolvedValue({ id: "d1", type: "BLOG_POST" } as never);
  vi.mocked(membershipRepository.findMembership).mockResolvedValue({} as never);
  vi.mocked(blogRepository.findPublishedContent).mockResolvedValue(text("Hello"));
  stored(draft);
});

describe("details", () => {
  it("shows them to everyone who can open the post", async () => {
    as("viewer");
    expect(await service.getDetails("w1", "d1", "viewer")).toEqual({
      summary: "Half the load time",
      tags: ["Postgres"],
      author: "Asha",
      publishRequest: null,
      published: null,
    });
  });

  it("refuses documents of another type", async () => {
    as("admin");
    vi.mocked(documentRepository.findById).mockResolvedValue({ id: "d1", type: "PRD" } as never);
    await expect(service.getDetails("w1", "d1", "admin")).rejects.toBeInstanceOf(BadRequestError);
    await expect(service.publish("w1", "d1", "admin")).rejects.toBeInstanceOf(BadRequestError);
  });

  it("saves only what was sent, and tells everyone who has the post open", async () => {
    as("editor");
    await service.updateDetails("w1", "d1", "editor", { tags: ["Postgres"] });
    expect(blogRepository.save).toHaveBeenCalledWith("d1", { tags: ["Postgres"] }, {});
    expect(collaborationHooks.blogChanged).toHaveBeenCalledWith("d1");
  });

  it("does not let viewers change anything", async () => {
    as("viewer");
    await expect(
      service.updateDetails("w1", "d1", "viewer", { summary: "Mine" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.requestPublish("w1", "d1", "viewer")).rejects.toBeInstanceOf(ForbiddenError);
    expect(blogRepository.save).not.toHaveBeenCalled();
  });
});

describe("edited since it was published", () => {
  it.each([
    ["nothing changed", published, text("Hello"), 7, false],
    ["the text changed", published, text("Hello again"), 8, true],
    ["a change was undone", published, text("Hello"), 9, false],
    ["it was renamed", { ...published, name: "New title" }, text("Hello"), 7, true],
    [
      "the tags changed",
      { ...published, blogDetails: { ...published.blogDetails!, tags: [] } },
      text("Hello"),
      7,
      true,
    ],
  ])("%s", async (_case, post, content, revision, editedSince) => {
    as("viewer");
    stored(post, content, revision);
    const details = await service.getDetails("w1", "d1", "viewer");
    expect(details.published).toMatchObject({
      slug: "why-we-moved-3f9a1c2b",
      by: "admin@example.com",
      editedSince,
    });
  });
});

describe("publishing", () => {
  it("is refused to editors", async () => {
    as("editor");
    await expect(service.publish("w1", "d1", "editor")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.unpublish("w1", "d1", "editor")).rejects.toBeInstanceOf(ForbiddenError);
    expect(blogRepository.publish).not.toHaveBeenCalled();
    expect(blogRepository.unpublish).not.toHaveBeenCalled();
  });

  it("saves live edits first, then copies the post and gives it an address", async () => {
    as("admin");
    await service.publish("w1", "d1", "admin");

    expect(collaborationHooks.flushDocument).toHaveBeenCalledWith("d1");
    expect(blogRepository.publish).toHaveBeenCalledWith(
      "d1",
      {
        title: "Why we moved",
        summary: "Half the load time",
        tags: ["Postgres"],
        content: text("Hello"),
        author: "Asha",
        contentRevision: 7,
        publishedById: "admin",
      },
      {},
    );
    expect(blogRepository.save).toHaveBeenCalledWith(
      "d1",
      {
        slug: expect.stringMatching(/^why-we-moved-[0-9a-f]{8}$/),
        publishRequestedAt: null,
        publishRequestedById: null,
      },
      {},
    );
    expect(notified()).toEqual([["BLOG_PUBLISHED", "author"]]);
  });

  it("keeps the address when it is published again under a new title", async () => {
    as("admin");
    stored({ ...published, name: "New title" });
    await service.publish("w1", "d1", "admin");
    expect(blogRepository.save).toHaveBeenCalledWith(
      "d1",
      expect.objectContaining({ slug: "why-we-moved-3f9a1c2b" }),
      {},
    );
  });

  it.each([[{}], [text("  ")]])("refuses an empty post", async (content) => {
    as("admin");
    stored(draft, content);
    await expect(service.publish("w1", "d1", "admin")).rejects.toBeInstanceOf(BadRequestError);
    expect(blogRepository.publish).not.toHaveBeenCalled();
  });

  it("does not notify people who left the workspace", async () => {
    as("admin");
    vi.mocked(membershipRepository.findMembership).mockResolvedValue(null);
    await service.publish("w1", "d1", "admin");
    expect(notified()).toEqual([]);
  });

  it("removes the public copy when unpublished", async () => {
    as("admin");
    stored(published);
    await service.unpublish("w1", "d1", "admin");
    expect(blogRepository.unpublish).toHaveBeenCalledWith("d1", {});
  });
});

describe("asking for publishing", () => {
  it("tells the owners and admins", async () => {
    as("editor");
    await service.requestPublish("w1", "d1", "editor");
    expect(notified()).toEqual([
      ["BLOG_PUBLISH_REQUESTED", "admin"],
      ["BLOG_PUBLISH_REQUESTED", "owner"],
    ]);
  });

  it("asking twice tells nobody again", async () => {
    as("editor");
    stored({
      ...draft,
      blogDetails: { ...draft.blogDetails!, publishRequestedAt: new Date() },
    });
    await service.requestPublish("w1", "d1", "editor");
    expect(notified()).toEqual([]);
  });

  it("is refused while readers already see this text", async () => {
    as("editor");
    stored(published);
    await expect(service.requestPublish("w1", "d1", "editor")).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("the public page", () => {
  it("is not found when nothing is published there", async () => {
    vi.mocked(blogRepository.findPublic).mockResolvedValue(null);
    await expect(service.getPublicPost("why-we-moved-3f9a1c2b")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it.each([
    ["Why we moved to Postgres!", /^why-we-moved-to-postgres-[0-9a-f]{8}$/],
    ["  Café & crème  ", /^cafe-creme-[0-9a-f]{8}$/],
    ["हमारी कहानी", /^post-[0-9a-f]{8}$/],
    ["x".repeat(100), /^x{60}-[0-9a-f]{8}$/],
  ])("has an address made from the title %s", (title, expected) => {
    const slug = createSlug(title);
    expect(slug).toMatch(expected);
    expect(publicPostParamsSchema.safeParse({ slug }).success).toBe(true);
  });
});

describe("updateBlogSchema", () => {
  it("trims, and lets both be emptied", () => {
    expect(updateBlogSchema.parse({ summary: "  Hi  ", tags: [" AI "] })).toEqual({
      summary: "Hi",
      tags: ["AI"],
    });
    expect(updateBlogSchema.parse({ summary: "", tags: [] })).toEqual({ summary: "", tags: [] });
  });

  it.each([
    ["nothing to change", {}],
    ["an unknown field", { summary: "Hi", published: true }],
    ["a long summary", { summary: "x".repeat(301) }],
    ["an empty tag", { tags: [" "] }],
    ["a long tag", { tags: ["x".repeat(31)] }],
    ["six tags", { tags: ["a", "b", "c", "d", "e", "f"] }],
    ["the same tag twice", { tags: ["React", "react"] }],
  ])("refuses %s", (_case, input) => {
    expect(updateBlogSchema.safeParse(input).success).toBe(false);
  });
});
