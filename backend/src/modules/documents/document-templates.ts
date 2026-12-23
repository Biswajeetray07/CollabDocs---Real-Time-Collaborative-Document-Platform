import type { DocumentType, Prisma } from "../../generated/prisma/client.js";

/**
 * The sections a new PRD starts with. The editor shows a hint under each one by its heading
 * (frontend/src/features/editor/section-hints.ts), so change both together.
 */
const PRD_SECTIONS = [
  "Problem",
  "Goals",
  "Non-goals",
  "Users",
  "Requirements",
  "Success metrics",
  "Milestones",
  "Open questions",
];

/** The same for a research paper. The frontend numbers them (all but Abstract and References). */
const PAPER_SECTIONS = [
  "Abstract",
  "Introduction",
  "Related work",
  "Method",
  "Results",
  "Discussion",
  "Conclusion",
  "References",
];

const EMPTY_LINE = { type: "paragraph" };
/** A job, degree or project to fill in: its title, organisation, place and dates. */
const EMPTY_ENTRY = { type: "resumeEntry" };
const EMPTY_BULLETS = {
  type: "bulletList",
  content: [{ type: "listItem", content: [EMPTY_LINE] }],
};

/** The sections of a new resume and what is under each. Their hints are in the same file. */
const RESUME_SECTIONS: [title: string, content: Prisma.InputJsonObject[]][] = [
  ["Summary", [EMPTY_LINE]],
  ["Experience", [EMPTY_ENTRY, EMPTY_BULLETS]],
  ["Education", [EMPTY_ENTRY]],
  ["Skills", [EMPTY_LINE]],
  ["Projects", [EMPTY_ENTRY, EMPTY_BULLETS]],
];

/** What is under each PRD heading: an empty line, or the first requirement, ready to write. */
function emptySection(title: string): Prisma.InputJsonObject {
  if (title !== "Requirements") {
    return { type: "paragraph" };
  }
  return {
    type: "requirementList",
    content: [
      {
        type: "requirement",
        attrs: { number: 1, priority: "MUST", status: "TODO" },
        content: [{ type: "paragraph" }],
      },
    ],
  };
}

function heading(level: number, text: string): Prisma.InputJsonObject {
  return { type: "heading", attrs: { level }, content: [{ type: "text", text }] };
}

/**
 * What a new document holds: ready sections for a PRD, paper or resume, nothing (`{}`) for other types.
 * Stored as the editor's JSON; the first editor to open it builds the live copy from it (the
 * collaboration seed), so the sections never appear twice.
 */
export function initialContent(type?: DocumentType): Prisma.InputJsonObject {
  if (type === "PRD") {
    return {
      type: "doc",
      content: PRD_SECTIONS.flatMap((title) => [heading(2, title), emptySection(title)]),
    };
  }
  if (type === "RESEARCH_PAPER") {
    // Level 1: papers have sections, subsections and one more level below them
    return {
      type: "doc",
      content: PAPER_SECTIONS.flatMap((title) => [heading(1, title), { type: "paragraph" }]),
    };
  }
  if (type === "RESUME") {
    return {
      type: "doc",
      content: RESUME_SECTIONS.flatMap(([title, content]) => [heading(1, title), ...content]),
    };
  }
  return {};
}
