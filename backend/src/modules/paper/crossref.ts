import { z } from "zod";
import { NotFoundError, ServiceUnavailableError } from "../../errors/app.error.js";
import { logger } from "../../lib/logger.js";
import {
  MAX_SOURCE_AUTHORS,
  SOURCE_LIMITS,
  type FindSourceInput,
  type PaperSourceInput,
} from "./paper.validator.js";
import { hasAuthor, isSameTitle } from "./source-match.js";

/*
 * Looks up what a DOI stands for at Crossref, the public registry of most publishers, and then at
 * DataCite, which has those of arXiv and data archives; or searches Crossref by a title or words.
 * Only the DOI, title or words are sent: nothing about the user, the workspace or the paper.
 */

const TIMEOUT_MS = 10_000;

const texts = z.array(z.string()).nullish();
const date = z.object({ "date-parts": z.array(z.array(z.number().nullable())) }).nullish();

/** The part of a work's record at Crossref we use. */
const workSchema = z.object({
  DOI: z.string(),
  type: z.string().nullish(),
  title: texts,
  subtitle: texts,
  "container-title": texts,
  author: z
    .array(
      z.object({
        given: z.string().nullish(),
        family: z.string().nullish(),
        /** Organisations have this instead. */
        name: z.string().nullish(),
      }),
    )
    .nullish(),
  volume: z.string().nullish(),
  issue: z.string().nullish(),
  page: z.string().nullish(),
  publisher: z.string().nullish(),
  "edition-number": z.string().nullish(),
  "published-print": date,
  issued: date,
  abstract: z.string().nullish(),
  "is-referenced-by-count": z.number().nullish(),
});

const answerSchema = z.object({ message: workSchema });
/** One odd record must not hide the others, so each is read on its own. */
const searchSchema = z.object({ message: z.object({ items: z.array(z.unknown()) }) });

type Work = z.infer<typeof workSchema>;

const TYPES: Record<string, PaperSourceInput["type"]> = {
  "journal-article": "ARTICLE",
  "proceedings-article": "CONFERENCE",
  "book-chapter": "CONFERENCE",
  "book-section": "CONFERENCE",
  "book-part": "CONFERENCE",
  "reference-entry": "CONFERENCE",
  book: "BOOK",
  monograph: "BOOK",
  "edited-book": "BOOK",
  "reference-book": "BOOK",
  proceedings: "BOOK",
  report: "BOOK",
  dissertation: "BOOK",
  // Preprints: a page on their server, also when the record names a journal.
  "posted-content": "WEBSITE",
};

/** Titles can hold tags (<i>E. coli</i>) and line breaks. */
function clean(text: string | null | undefined, max: number): string {
  return (text ?? "")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

function authorsOf(work: Work): string[] {
  const names = (work.author ?? [])
    .map(({ given, family, name }) => {
      // The comma separates surname and first names, so an organisation's name has none.
      if (!family) return clean((name ?? given)?.replaceAll(",", ""), SOURCE_LIMITS.author);
      return clean(given ? `${family}, ${given}` : family, SOURCE_LIMITS.author);
    })
    .filter(Boolean);
  if (names.length <= MAX_SOURCE_AUTHORS) return names;
  // Large collaborations: the last author stays, as APA prints it.
  return [...names.slice(0, MAX_SOURCE_AUTHORS - 1), ...names.slice(-1)];
}

export function toSource(work: Work): PaperSourceInput {
  const containers = work["container-title"] ?? [];
  const type = TYPES[work.type ?? ""] ?? (containers.length > 0 ? "ARTICLE" : "WEBSITE");
  const title = clean(work.title?.[0], SOURCE_LIMITS.title);
  const subtitle = clean(work.subtitle?.[0], SOURCE_LIMITS.title);
  const fullTitle = subtitle && !title.includes(subtitle) ? `${title}: ${subtitle}` : title;
  const short = (text: string | null | undefined) => clean(text, SOURCE_LIMITS.short);
  const year = (work["published-print"] ?? work.issued)?.["date-parts"][0]?.[0];

  const source: PaperSourceInput = {
    type,
    title: fullTitle.slice(0, SOURCE_LIMITS.title).trim(),
    authors: authorsOf(work),
    year: year ? String(year) : "",
    // A paper in a series has two: the series, then the book itself.
    container: clean(
      type === "CONFERENCE" ? containers.at(-1) : containers[0],
      SOURCE_LIMITS.container,
    ),
    volume: short(work.volume),
    issue: short(work.issue),
    pages: short(work.page),
    publisher: clean(work.publisher, SOURCE_LIMITS.publisher),
    edition: short(work["edition-number"]),
    doi: work.DOI,
    url: "",
    accessed: "",
  };
  if (type !== "WEBSITE") return source;
  const url = `https://doi.org/${work.DOI}`;
  return { ...source, container: source.publisher, publisher: "", doi: "", url };
}

// ── DataCite ────────────────────────────────────────────────────────────────

/** The part of DataCite's answer we use. */
const dataCiteSchema = z.object({
  data: z.object({
    attributes: z.object({
      doi: z.string(),
      titles: z.array(z.object({ title: z.string().nullish() })).nullish(),
      creators: z
        .array(
          z.object({
            name: z.string().nullish(),
            nameType: z.string().nullish(),
            givenName: z.string().nullish(),
            familyName: z.string().nullish(),
          }),
        )
        .nullish(),
      publisher: z.string().nullish(),
      publicationYear: z.number().nullish(),
      types: z.object({ resourceTypeGeneral: z.string().nullish() }).nullish(),
      container: z.object({ title: z.string().nullish() }).nullish(),
    }),
  }),
});

type DataCiteWork = z.infer<typeof dataCiteSchema>["data"]["attributes"];

/** DataCite's types in Crossref's words. Others (preprints, data, software) are web pages. */
const DATACITE_TYPES: Record<string, string> = {
  JournalArticle: "journal-article",
  ConferencePaper: "proceedings-article",
  BookChapter: "book-chapter",
  Book: "book",
  ConferenceProceeding: "proceedings",
  Report: "report",
  Dissertation: "dissertation",
};

function asCrossrefWork(work: DataCiteWork): Work {
  const type = DATACITE_TYPES[work.types?.resourceTypeGeneral ?? ""];
  const container = work.container?.title;
  return {
    DOI: work.doi,
    type,
    title: [work.titles?.[0]?.title ?? ""],
    "container-title": type && container ? [container] : [],
    author: (work.creators ?? []).map(({ name, nameType, givenName, familyName }) => {
      if (familyName) return { family: familyName, given: givenName };
      // Some records only have the whole name, as "Surname, First names".
      const [family, given] = (name ?? "").split(/,\s*/, 2);
      return nameType !== "Organizational" && given ? { family, given } : { name };
    }),
    publisher: work.publisher,
    issued: { "date-parts": [[work.publicationYear ?? null]] },
  };
}

// ── The lookup ──────────────────────────────────────────────────────────────

/** Null when the registry does not know the DOI. */
async function ask<T>(url: string, schema: z.ZodType<T>): Promise<T | null> {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
  return schema.parse(await response.json());
}

async function findWork(doi: string): Promise<Work | null> {
  const id = encodeURIComponent(doi);
  const crossref = await ask(`https://api.crossref.org/works/${id}`, answerSchema);
  if (crossref) return crossref.message;
  const dataCite = await ask(`https://api.datacite.org/dois/${id}`, dataCiteSchema);
  return dataCite && asCrossrefWork(dataCite.data.attributes);
}

async function orUnavailable<T>(lookup: () => Promise<T>): Promise<T> {
  try {
    return await lookup();
  } catch (error) {
    logger.warn({ err: error }, "Source lookup failed");
    throw new ServiceUnavailableError(
      "The DOI registry did not answer. Try again in a moment, or fill in the source by hand.",
    );
  }
}

export async function lookUpDoi(doi: string): Promise<PaperSourceInput> {
  const work = await orUnavailable(() => findWork(doi));
  if (!work) {
    throw new NotFoundError("This DOI was not found. Check it, or fill in the source by hand.");
  }
  return toSource(work);
}

const SEARCH_RESULTS = "10";
const SEARCH_FIELDS =
  "DOI,type,title,subtitle,container-title,author,volume,issue,page,publisher,published-print,issued";

/** The years may differ by one: a paper is often online the year before it is printed. */
const YEARS_APART = 1;

/** The works a search answers with, as far as they can be read. */
async function search(query: Record<string, string>): Promise<Work[]> {
  const words = new URLSearchParams({ rows: SEARCH_RESULTS, ...query });
  const answer = await ask(`https://api.crossref.org/works?${words}`, searchSchema);
  return (answer?.message.items ?? []).flatMap((item) => {
    const work = workSchema.safeParse(item);
    return work.success ? [work.data] : [];
  });
}

/** Works with this title by this author at Crossref, the best first. Only the title is sent. */
async function searchByTitle({ title, author, year }: FindSourceInput) {
  // Many works are called "Deep learning": the title alone does not say which one is meant.
  if (!author && !year) return [];
  const works = await search({ "query.bibliographic": title, select: SEARCH_FIELDS });
  const apart = (source: PaperSourceInput) =>
    year && source.year ? Math.abs(Number(source.year) - Number(year)) : 0;

  return works
    .map(toSource)
    .filter(
      (source) =>
        isSameTitle(source.title, title) &&
        hasAuthor(source.authors, author) &&
        apart(source) <= YEARS_APART,
    )
    .sort(
      (a, b) =>
        apart(a) - apart(b) ||
        // The published paper before its preprint.
        Number(a.type === "WEBSITE") - Number(b.type === "WEBSITE"),
    );
}

/** The record of a source in a typed list, by its DOI or else its title; null if there is none. */
export async function findSource(sought: FindSourceInput): Promise<PaperSourceInput | null> {
  return orUnavailable(async () => {
    if (sought.doi) {
      const work = await findWork(sought.doi);
      const source = work && toSource(work);
      // A mistyped DOI can be that of another work.
      if (source && isSameTitle(source.title, sought.title)) return source;
    }
    return (await searchByTitle(sought))[0] ?? null;
  });
}

// ── Searching for something to cite ─────────────────────────────────────────

/** A work a search found, with what helps to choose. */
export interface SearchResult {
  source: PaperSourceInput;
  /** Its beginning; empty when the publisher gave none. */
  abstract: string;
  /** How many works at Crossref cite it. */
  citedBy: number;
}

const MAX_ABSTRACT = 700;

/** What a paper cites most. Without preprints, reviews, figures and the like. */
const CITABLE = ["journal-article", "proceedings-article", "book-chapter", "book", "monograph"]
  .map((type) => `type:${type}`)
  .join(",");

function abstractOf(work: Work): string {
  // Each tag is the end of a word here: "<title>Abstract</title><p>We…".
  const text = clean((work.abstract ?? "").replace(/<[^>]+>/g, " "), 20_000).replace(
    /^(abstract|summary)\b[\s:.]*/i,
    "",
  );
  return text.length > MAX_ABSTRACT ? `${text.slice(0, MAX_ABSTRACT).trimEnd()}…` : text;
}

/** Works about these words, the best match first. */
export async function searchSources(words: string): Promise<SearchResult[]> {
  const works = await orUnavailable(() =>
    search({
      "query.bibliographic": words,
      filter: CITABLE,
      select: `${SEARCH_FIELDS},abstract,is-referenced-by-count`,
    }),
  );
  return works
    .map((work) => ({
      source: toSource(work),
      abstract: abstractOf(work),
      citedBy: work["is-referenced-by-count"] ?? 0,
    }))
    .filter(({ source }) => source.title && source.authors.length > 0);
}
