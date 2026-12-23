import { beforeEach, describe, expect, it, vi } from "vitest";
import { BadRequestError, ForbiddenError } from "../../errors/app.error.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import { initialContent } from "../documents/document-templates.js";
import { documentRepository } from "../documents/document.repository.js";
import { resumeRepository } from "./resume.repository.js";
import { ResumeService } from "./resume.service.js";
import { updateResumeSchema } from "./resume.validator.js";

// Who may read and change a resume's details, and what is accepted. No database.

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
vi.mock("../collaboration/collab.hooks.js", () => ({
  collaborationHooks: { resumeChanged: vi.fn() },
}));
vi.mock("./resume.repository.js", () => ({
  resumeRepository: { find: vi.fn(), save: vi.fn() },
}));

const service = new ResumeService();

function as(role: "editor" | "viewer") {
  vi.mocked(documentAccessService.resolveDocumentAccess).mockResolvedValue({
    canRead: true,
    canEdit: role === "editor",
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(documentRepository.findById).mockResolvedValue({ id: "d1", type: "RESUME" } as never);
  vi.mocked(resumeRepository.find).mockResolvedValue(null);
});

describe("resume details", () => {
  it("are empty, on A4 in the classic design, until something is changed", async () => {
    as("viewer");
    expect(await service.getDetails("w1", "d1", "viewer")).toEqual({
      fullName: "",
      headline: "",
      email: "",
      phone: "",
      city: "",
      links: [],
      design: "CLASSIC",
      style: {},
      paperSize: "A4",
    });
  });

  it("saves only what was sent, and tells everyone who has the resume open", async () => {
    as("editor");
    const changes = { fullName: "Asha Rao", phone: "" };
    await service.updateDetails("w1", "d1", "editor", updateResumeSchema.parse(changes));
    expect(resumeRepository.save).toHaveBeenCalledWith("d1", changes, {});
    expect(collaborationHooks.resumeChanged).toHaveBeenCalledWith("d1");
  });

  it("does not let viewers change anything", async () => {
    as("viewer");
    await expect(
      service.updateDetails("w1", "d1", "viewer", { city: "Pune" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(resumeRepository.save).not.toHaveBeenCalled();
  });

  it("refuses documents of another type", async () => {
    as("editor");
    vi.mocked(documentRepository.findById).mockResolvedValue({ id: "d1", type: "PRD" } as never);
    await expect(service.getDetails("w1", "d1", "editor")).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe("what is accepted", () => {
  it("takes contact details, links and a design", () => {
    const input = {
      email: "asha@example.com",
      phone: "+91 98765 43210",
      links: ["https://github.com/asha", "https://asha.dev/"],
      design: "MODERN",
      paperSize: "LETTER",
    };
    expect(updateResumeSchema.parse(input)).toEqual(input);
    expect(updateResumeSchema.parse({ email: "" })).toEqual({ email: "" });
  });

  it("takes changes to the design, and none to go back to it", () => {
    const style = {
      accent: "#1d4ed8",
      font: "GARAMOND",
      size: 10.5,
      spacing: "TIGHT",
      margins: "WIDE",
    };
    expect(updateResumeSchema.parse({ style })).toEqual({ style });
    expect(updateResumeSchema.parse({ style: {} })).toEqual({ style: {} });
  });

  it.each([
    ["nothing", {}],
    ["an invalid email address", { email: "asha" }],
    ["a name that is too long", { fullName: "x".repeat(101) }],
    ["a link that is not a web page", { links: ["javascript:alert(1)"] }],
    ["too many links", { links: Array.from({ length: 7 }, (_, n) => `https://a.dev/${n}`) }],
    ["an unknown design", { design: "FANCY" }],
    ["a colour that is none", { style: { accent: "red; background: url(x)" } }],
    ["an unknown font", { style: { font: "COMIC_SANS" } }],
    ["text too small to read", { style: { size: 5 } }],
    ["unknown fields", { city: "Pune", photo: "me.png" }],
  ])("refuses %s", (_case, input) => {
    expect(updateResumeSchema.safeParse(input).success).toBe(false);
  });
});

describe("a new resume", () => {
  it("starts with its sections, and an entry to fill in for work, studies and projects", () => {
    const { content } = initialContent("RESUME") as {
      content: { type: string; content?: { text: string }[] }[];
    };
    const outline = content.map((node) =>
      node.type === "heading" ? node.content?.[0]?.text : node.type,
    );
    expect(outline).toEqual([
      ...["Summary", "paragraph"],
      ...["Experience", "resumeEntry", "bulletList"],
      ...["Education", "resumeEntry"],
      ...["Skills", "paragraph"],
      ...["Projects", "resumeEntry", "bulletList"],
    ]);
  });
});
