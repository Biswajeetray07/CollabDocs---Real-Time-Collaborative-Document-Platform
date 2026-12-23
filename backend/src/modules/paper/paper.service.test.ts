import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../errors/app.error.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import { initialContent } from "../documents/document-templates.js";
import { documentRepository } from "../documents/document.repository.js";
import { findSource, lookUpDoi, searchSources } from "./crossref.js";
import { paperRepository } from "./paper.repository.js";
import { PaperService, sourceKey } from "./paper.service.js";
import {
  lookUpDoiSchema,
  MAX_SOURCES,
  sourceSchema,
  updatePaperSchema,
  type PaperSourceInput,
} from "./paper.validator.js";

// Who may read and change a paper's details, and what is accepted. No database.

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
  collaborationHooks: { paperChanged: vi.fn() },
}));
vi.mock("./paper.repository.js", () => ({
  paperRepository: {
    find: vi.fn(),
    save: vi.fn(),
    findSources: vi.fn(),
    saveSource: vi.fn(),
    addSources: vi.fn(),
    deleteSource: vi.fn(),
  },
}));
vi.mock("./crossref.js", () => ({
  findSource: vi.fn(),
  lookUpDoi: vi.fn(),
  searchSources: vi.fn(),
}));

const service = new PaperService();
const deepLearning: PaperSourceInput = {
  type: "ARTICLE",
  title: "Deep learning",
  authors: ["LeCun, Yann", "Bengio, Yoshua", "Hinton, Geoffrey"],
  year: "2015",
  container: "Nature",
  volume: "521",
  issue: "7553",
  pages: "436-444",
  publisher: "",
  edition: "",
  doi: "10.1038/nature14539",
  url: "",
  accessed: "",
};
const author = { name: "Asha Rao", affiliation: "IIT Delhi", email: "asha@example.com" };

function as(role: "editor" | "viewer") {
  vi.mocked(documentAccessService.resolveDocumentAccess).mockResolvedValue({
    canRead: true,
    canEdit: role === "editor",
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(documentRepository.findById).mockResolvedValue({
    id: "d1",
    type: "RESEARCH_PAPER",
  } as never);
  vi.mocked(paperRepository.find).mockResolvedValue(null);
  vi.mocked(paperRepository.findSources).mockResolvedValue([]);
});

describe("paper details", () => {
  it("shows the defaults to everyone until something is changed", async () => {
    as("viewer");
    expect(await service.getDetails("w1", "d1", "viewer")).toEqual({
      format: "IEEE",
      authors: [],
      keywords: [],
      instructor: "",
      course: "",
      dueDate: "",
      sources: [],
    });
  });

  it("saves the course of a student paper, and clears a field with an empty text", async () => {
    as("editor");
    const changes = { instructor: "Dr. Meera Nair", course: "CS 101", dueDate: "" };
    await service.updateDetails("w1", "d1", "editor", updatePaperSchema.parse(changes));
    expect(paperRepository.save).toHaveBeenCalledWith("d1", changes, {});
  });

  it("saves only what was sent, and tells everyone who has the paper open", async () => {
    as("editor");
    await service.updateDetails("w1", "d1", "editor", { format: "APA" });
    expect(paperRepository.save).toHaveBeenCalledWith("d1", { format: "APA" }, {});
    expect(collaborationHooks.paperChanged).toHaveBeenCalledWith("d1");
  });

  it("does not let viewers change anything", async () => {
    as("viewer");
    await expect(
      service.updateDetails("w1", "d1", "viewer", { keywords: ["Maps"] }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(paperRepository.save).not.toHaveBeenCalled();
  });

  it("refuses documents of another type", async () => {
    as("editor");
    vi.mocked(documentRepository.findById).mockResolvedValue({ id: "d1", type: "PRD" } as never);
    await expect(service.getDetails("w1", "d1", "editor")).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe("sources", () => {
  const saved = { ...deepLearning, id: "lecun2015deep" };

  it("adds one under a readable key, and tells everyone who has the paper open", async () => {
    as("editor");
    vi.mocked(paperRepository.findSources).mockResolvedValueOnce([]).mockResolvedValueOnce([saved]);
    expect(await service.addSource("w1", "d1", "editor", deepLearning)).toEqual({
      id: "lecun2015deep",
      sources: [saved],
    });
    expect(paperRepository.saveSource).toHaveBeenCalledWith("d1", "lecun2015deep", deepLearning, {});
    expect(collaborationHooks.paperChanged).toHaveBeenCalledWith("d1");
  });

  it("refuses the same DOI twice, however it is written", async () => {
    as("editor");
    vi.mocked(paperRepository.findSources).mockResolvedValue([saved]);
    const again = { ...deepLearning, doi: "10.1038/NATURE14539" };
    await expect(service.addSource("w1", "d1", "editor", again)).rejects.toBeInstanceOf(
      ConflictError,
    );
    // Changing the source itself is not a second one.
    await service.updateSource("w1", "d1", "editor", saved.id, { ...again, year: "2016" });
    expect(paperRepository.saveSource).toHaveBeenCalledTimes(1);
  });

  it("adds a whole list, keeping those the paper has", async () => {
    as("editor");
    vi.mocked(paperRepository.findSources).mockResolvedValue([saved]);
    const maps = { ...deepLearning, title: "Maps", doi: "" };
    const list = [
      { ...deepLearning, doi: "10.1038/NATURE14539", title: "Deep Learning (review)" },
      { ...deepLearning, doi: "", title: "Deep  Learning." },
      maps,
      { ...maps, title: "MAPS" },
      { ...maps, year: "2016" },
    ];
    const { ids, sources } = await service.addSources("w1", "d1", "editor", list);
    expect(ids).toEqual([saved.id, saved.id, "lecun2015maps", "lecun2015maps", "lecun2016maps"]);
    expect(sources).toHaveLength(3);
    expect(paperRepository.addSources).toHaveBeenCalledWith("d1", sources.slice(1), {});

    const many = Array.from({ length: MAX_SOURCES }, (_, index) => ({ ...maps, title: `${index}` }));
    await expect(service.addSources("w1", "d1", "editor", many)).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });

  it("does not bring back a source someone else deleted", async () => {
    as("editor");
    await expect(
      service.updateSource("w1", "d1", "editor", saved.id, deepLearning),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("is for editors only, looking up a DOI too", async () => {
    as("viewer");
    const refused = [
      service.addSource("w1", "d1", "viewer", deepLearning),
      service.updateSource("w1", "d1", "viewer", saved.id, deepLearning),
      service.deleteSource("w1", "d1", "viewer", saved.id),
      service.lookUpDoi("w1", "d1", "viewer", deepLearning.doi),
      service.addSources("w1", "d1", "viewer", [deepLearning]),
      service.findSource("w1", "d1", "viewer", { title: "Maps", author: "", year: "", doi: "" }),
      service.searchSources("w1", "d1", "viewer", "sleep and grades"),
    ];
    for (const result of await Promise.allSettled(refused)) {
      expect(result).toMatchObject({ reason: expect.any(ForbiddenError) });
    }
    expect(lookUpDoi).not.toHaveBeenCalled();
    expect(findSource).not.toHaveBeenCalled();
    expect(searchSources).not.toHaveBeenCalled();
  });
});

describe("source keys", () => {
  const key = (changes: Partial<PaperSourceInput>, taken: string[] = []) =>
    sourceKey({ ...deepLearning, ...changes }, new Set(taken));

  it("are made of the first author, the year and the title", () => {
    expect(key({ title: "The state of the art" })).toBe("lecun2015state");
    expect(key({ authors: ["Müller, Jörg"], title: "On maps" })).toBe("muller2015maps");
    expect(key({ authors: [], year: "" })).toBe("deep");
    expect(key({ authors: ["李, 明"], year: "", title: "深度学习" })).toBe("source");
  });

  it("are never used twice", () => {
    expect(key({}, ["lecun2015deep", "lecun2015deep-2"])).toBe("lecun2015deep-3");
  });
});

describe("what is accepted as a source", () => {
  it("takes one with only a type and a title", () => {
    const empty = Object.fromEntries(Object.keys(deepLearning).map((field) => [field, ""]));
    const source = { ...empty, type: "BOOK", title: "Maps", authors: [] };
    expect(sourceSchema.parse(source)).toEqual(source);
  });

  it.each([
    ["no title", { title: " " }],
    ["an unknown type", { type: "PODCAST" }],
    ["an invalid DOI", { doi: "nature14539" }],
    ["an address that is not a web page", { url: "javascript:alert(1)" }],
    ["another kind of address", { url: "ftp://example.com/paper" }],
    ["an invalid date", { accessed: "yesterday" }],
    ["unknown fields", { id: "mine" }],
  ])("refuses %s", (_case, changes) => {
    expect(sourceSchema.safeParse({ ...deepLearning, ...changes }).success).toBe(false);
  });

  it.each(["10.1038/nature14539", " https://doi.org/10.1038/nature14539", "doi: 10.1038/nature14539"])(
    "reads the DOI in %j",
    (doi) => {
      expect(lookUpDoiSchema.parse({ doi })).toEqual({ doi: "10.1038/nature14539" });
    },
  );

  it("refuses to look up anything else", () => {
    expect(lookUpDoiSchema.safeParse({ doi: "https://example.com/paper" }).success).toBe(false);
  });
});

describe("what is accepted", () => {
  it("takes a format, authors and keywords", () => {
    const input = { format: "LNCS", authors: [author, { ...author, email: "" }], keywords: ["Maps"] };
    expect(updatePaperSchema.parse(input)).toEqual(input);
  });

  it.each([
    ["nothing", {}],
    ["an unknown format", { format: "HARVARD" }],
    ["an author without a name", { authors: [{ ...author, name: " " }] }],
    ["an invalid email address", { authors: [{ ...author, email: "asha" }] }],
    ["too many authors", { authors: Array.from({ length: 21 }, () => author) }],
    ["the same keyword twice", { keywords: ["Maps", "maps"] }],
    ["a keyword that is too long", { keywords: ["x".repeat(51)] }],
    ["a course that is too long", { course: "x".repeat(101) }],
    ["unknown fields", { format: "IEEE", title: "Mine" }],
  ])("refuses %s", (_case, input) => {
    expect(updatePaperSchema.safeParse(input).success).toBe(false);
  });
});

describe("a new paper", () => {
  it("starts with its sections, each with an empty line to write in", () => {
    const { content } = initialContent("RESEARCH_PAPER") as {
      content: { type: string; content?: { text: string }[] }[];
    };
    const headings = content.filter((node) => node.type === "heading");
    expect(headings[0]?.content?.[0]?.text).toBe("Abstract");
    expect(headings.at(-1)?.content?.[0]?.text).toBe("References");
    expect(content).toHaveLength(headings.length * 2);
  });
});
