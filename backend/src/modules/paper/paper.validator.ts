import { z } from "zod";
import { PaperFormat } from "../../generated/prisma/client.js";

export const paperParamsSchema = z.object({
  workspaceId: z.string().uuid("Invalid workspace ID format"),
  documentId: z.string().uuid("Invalid document ID format"),
});

export type PaperParamsInput = z.infer<typeof paperParamsSchema>;

/** The frontend keeps to the same limits (frontend/src/features/paper/types.ts). */
export const MAX_AUTHORS = 20;
export const MAX_AUTHOR_NAME_LENGTH = 100;
export const MAX_AFFILIATION_LENGTH = 200;
export const MAX_KEYWORDS = 10;
export const MAX_KEYWORD_LENGTH = 50;
export const MAX_COURSE_FIELD_LENGTH = 100;

const authorSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "An author needs a name")
      .max(MAX_AUTHOR_NAME_LENGTH, `A name can have at most ${MAX_AUTHOR_NAME_LENGTH} characters`),
    affiliation: z
      .string()
      .trim()
      .max(
        MAX_AFFILIATION_LENGTH,
        `An affiliation can have at most ${MAX_AFFILIATION_LENGTH} characters`,
      ),
    /** Printed under the author; empty when there is none. */
    email: z.union([z.literal(""), z.string().trim().email("Invalid email address").max(254)]),
  })
  .strict();

export type PaperAuthor = z.infer<typeof authorSchema>;

const keywordSchema = z
  .string()
  .trim()
  .min(1, "A keyword cannot be empty")
  .max(MAX_KEYWORD_LENGTH, `A keyword can have at most ${MAX_KEYWORD_LENGTH} characters`);

/** The teacher, course and due date of a student paper, as they are printed; "" removes it. */
const courseFieldSchema = z
  .string()
  .trim()
  .max(MAX_COURSE_FIELD_LENGTH, `Use at most ${MAX_COURSE_FIELD_LENGTH} characters`);

/** Only what is sent changes; authors and keywords are always sent as the whole list. */
export const updatePaperSchema = z
  .object({
    format: z.nativeEnum(PaperFormat).optional(),
    authors: z
      .array(authorSchema)
      .max(MAX_AUTHORS, `A paper can have at most ${MAX_AUTHORS} authors`)
      .optional(),
    keywords: z
      .array(keywordSchema)
      .max(MAX_KEYWORDS, `A paper can have at most ${MAX_KEYWORDS} keywords`)
      .refine((words) => new Set(words.map((word) => word.toLowerCase())).size === words.length, {
        message: "Each keyword can be used once",
      })
      .optional(),
    instructor: courseFieldSchema.optional(),
    course: courseFieldSchema.optional(),
    dueDate: courseFieldSchema.optional(),
  })
  .strict()
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: "Nothing to change",
  });

export type UpdatePaperInput = z.infer<typeof updatePaperSchema>;

// ─── Sources ────────────────────────────────────────────────────────────────

export const sourceParamsSchema = paperParamsSchema.extend({
  sourceId: z.string().regex(/^[a-z0-9-]{1,100}$/, "Invalid source ID format"),
});

export type SourceParamsInput = z.infer<typeof sourceParamsSchema>;

export const MAX_SOURCES = 200;
export const MAX_SOURCE_AUTHORS = 50;
export const SOURCE_LIMITS = {
  title: 500,
  author: 150,
  container: 300,
  publisher: 200,
  /** Year, volume, issue, pages and edition. */
  short: 50,
  doi: 200,
  url: 2000,
};

const DOI = /^10\.\d{4,9}\/\S+$/;

const sourceText = (max: number) => z.string().trim().max(max, `Use at most ${max} characters`);

/** Everything but the type and title may be empty ("" or no authors). */
export const sourceSchema = z
  .object({
    /** CONFERENCE is any part of a book: a paper in proceedings or a chapter. */
    type: z.enum(["ARTICLE", "CONFERENCE", "BOOK", "WEBSITE"]),
    title: sourceText(SOURCE_LIMITS.title).min(1, "A source needs a title"),
    /** "Surname, First names", or the name of an organisation without a comma. */
    authors: z
      .array(sourceText(SOURCE_LIMITS.author).min(1, "An author needs a name"))
      .max(MAX_SOURCE_AUTHORS, `A source can have at most ${MAX_SOURCE_AUTHORS} authors`),
    year: sourceText(SOURCE_LIMITS.short),
    /** What it appeared in: the journal, proceedings, book or website. */
    container: sourceText(SOURCE_LIMITS.container),
    volume: sourceText(SOURCE_LIMITS.short),
    issue: sourceText(SOURCE_LIMITS.short),
    pages: sourceText(SOURCE_LIMITS.short),
    publisher: sourceText(SOURCE_LIMITS.publisher),
    edition: sourceText(SOURCE_LIMITS.short),
    doi: z.union([z.literal(""), sourceText(SOURCE_LIMITS.doi).regex(DOI, "Invalid DOI")]),
    url: z.union([
      z.literal(""),
      sourceText(SOURCE_LIMITS.url)
        .url("Invalid web address")
        .regex(/^https?:\/\//i, "A web address starts with https://"),
    ]),
    /** When a web page was read, as YYYY-MM-DD. */
    accessed: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date")]),
  })
  .strict();

export type PaperSourceInput = z.infer<typeof sourceSchema>;

/** Those of a typed list of references, added together. */
export const addSourcesSchema = z
  .object({ sources: z.array(sourceSchema).min(1, "Nothing to add").max(MAX_SOURCES) })
  .strict();

export type AddSourcesInput = z.infer<typeof addSourcesSchema>;

/** What a typed reference says, to find its record; only the title is always there. */
export const findSourceSchema = z
  .object({
    title: sourceText(SOURCE_LIMITS.title).min(1, "A source needs a title"),
    /** The surname of its first author. */
    author: sourceText(SOURCE_LIMITS.author),
    year: z.union([z.literal(""), z.string().regex(/^\d{4}$/, "Invalid year")]),
    doi: z.union([z.literal(""), sourceText(SOURCE_LIMITS.doi).regex(DOI, "Invalid DOI")]),
  })
  .strict();

export type FindSourceInput = z.infer<typeof findSourceSchema>;

/** A few words on what a source should be about. */
export const searchSourcesSchema = z
  .object({ words: sourceText(200).min(3, "Search for at least 3 characters") })
  .strict();

export type SearchSourcesInput = z.infer<typeof searchSourcesSchema>;

/** A DOI as people paste it: bare, after "doi:", or as a link. */
export const lookUpDoiSchema = z
  .object({
    doi: z
      .string()
      .trim()
      .max(300, "That is too long for a DOI")
      .transform((text) => text.replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, ""))
      .pipe(z.string().regex(DOI, "A DOI looks like 10.1038/nature14539")),
  })
  .strict();

export type LookUpDoiInput = z.infer<typeof lookUpDoiSchema>;
