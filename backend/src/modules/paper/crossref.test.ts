import { afterEach, describe, expect, it, vi } from "vitest";
import { NotFoundError, ServiceUnavailableError } from "../../errors/app.error.js";
import { findSource, lookUpDoi, searchSources } from "./crossref.js";
import { sourceSchema } from "./paper.validator.js";

// Crossref's answers turned into sources. No network: fetch is replaced.

function crossrefAnswers(message: unknown, status = 200) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ message }), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("finding the source a typed reference names", () => {
  const sought = { title: "Deep learning.", author: "LeCun", year: "2015", doi: "" };
  const work = {
    DOI: "10.1038/nature14539",
    type: "journal-article",
    title: ["Deep learning"],
    "container-title": ["Nature"],
    author: [{ given: "Yann", family: "LeCun" }],
    issued: { "date-parts": [[2015]] },
  };
  const other = { ...work, DOI: "10.1000/other", author: [{ given: "Ian", family: "Goodfellow" }] };

  it("takes the one with that title, author and year, sending only the title", async () => {
    const fetchMock = crossrefAnswers({
      items: [
        { odd: true },
        other,
        { ...work, DOI: "10.1000/deeper", title: ["Deeper learning"] },
        { ...work, DOI: "10.1000/old", issued: { "date-parts": [[2009]] } },
        { ...work, DOI: "10.1000/early", issued: { "date-parts": [[2014]] } },
        { ...work, DOI: "10.1000/preprint", type: "posted-content" },
        work,
      ],
    });
    expect(await findSource(sought)).toMatchObject({ doi: "10.1038/nature14539", year: "2015" });
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(new URL(url).searchParams.get("query.bibliographic")).toBe("Deep learning.");
    expect(url).not.toContain("LeCun");
  });

  it("finds nothing rather than another work of that name", async () => {
    const fetchMock = crossrefAnswers({ items: [other] });
    expect(await findSource(sought)).toBeNull();
    expect(await findSource({ ...sought, author: "", year: "" })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("goes by the DOI if it has one, unless that is another work's", async () => {
    crossrefAnswers(work);
    const withDoi = { ...sought, author: "", year: "", doi: "10.1038/nature14539" };
    expect(await findSource(withDoi)).toMatchObject({ title: "Deep learning" });
    expect(await findSource({ ...withDoi, title: "Maps" })).toBeNull();
  });
});

describe("searching for something to cite", () => {
  it("gives what helps to choose, sending only the words", async () => {
    const work = {
      DOI: "10.1000/sleep",
      type: "journal-article",
      title: ["Sleep and grades"],
      author: [{ given: "Ann", family: "Lee" }],
      issued: { "date-parts": [[2019]] },
      abstract: "<jats:title>Abstract</jats:title><jats:p>We asked 88 students.</jats:p>",
      "is-referenced-by-count": 12,
    };
    const fetchMock = crossrefAnswers({
      items: [work, { ...work, author: [] }, { ...work, title: [], abstract: null }],
    });
    const results = await searchSources("sleep exam grades");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      source: { title: "Sleep and grades", authors: ["Lee, Ann"], doi: "10.1000/sleep" },
      abstract: "We asked 88 students.",
      citedBy: 12,
    });
    expect(sourceSchema.safeParse(results[0]?.source).success).toBe(true);

    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    const sent = new URL(url).searchParams;
    expect([...sent.keys()].sort()).toEqual(["filter", "query.bibliographic", "rows", "select"]);
    expect(sent.get("query.bibliographic")).toBe("sleep exam grades");
  });
});

describe("looking up a DOI", () => {
  it("reads a journal article, sending only the DOI", async () => {
    const fetchMock = crossrefAnswers({
      DOI: "10.1038/nature14539",
      type: "journal-article",
      title: ["Deep learning"],
      "container-title": ["Nature"],
      author: [
        { given: "Yann", family: "LeCun", sequence: "first" },
        { name: "Example Lab, Inc." },
      ],
      volume: "521",
      issue: "7553",
      page: "436-444",
      publisher: "Springer Science and Business Media LLC",
      issued: { "date-parts": [[2015, 5, 27]] },
    });
    const source = await lookUpDoi("10.1038/nature14539");
    expect(source).toEqual({
      type: "ARTICLE",
      title: "Deep learning",
      authors: ["LeCun, Yann", "Example Lab Inc."],
      year: "2015",
      container: "Nature",
      volume: "521",
      issue: "7553",
      pages: "436-444",
      publisher: "Springer Science and Business Media LLC",
      edition: "",
      doi: "10.1038/nature14539",
      url: "",
      accessed: "",
    });
    expect(sourceSchema.safeParse(source).success).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.crossref.org/works/10.1038%2Fnature14539",
      expect.objectContaining({ headers: { Accept: "application/json" } }),
    );
  });

  it("names the book, not its series, and the year it was printed", async () => {
    crossrefAnswers({
      DOI: "10.1007/example",
      type: "book-chapter",
      title: ["<i>U-Net</i>:\n  Networks &amp; images"],
      "container-title": ["Lecture Notes in Computer Science", "MICCAI 2015"],
      "published-print": { "date-parts": [[2016]] },
      issued: { "date-parts": [[2015]] },
    });
    expect(await lookUpDoi("10.1007/example")).toMatchObject({
      type: "CONFERENCE",
      title: "U-Net: Networks & images",
      container: "MICCAI 2015",
      year: "2016",
      authors: [],
    });
  });

  it("takes a preprint as a page on its server", async () => {
    crossrefAnswers({
      DOI: "10.1101/example",
      type: "posted-content",
      title: ["Early results"],
      publisher: "bioRxiv",
      issued: { "date-parts": [[null]] },
    });
    const source = await lookUpDoi("10.1101/example");
    expect(source).toMatchObject({
      type: "WEBSITE",
      container: "bioRxiv",
      year: "",
      doi: "",
      url: "https://doi.org/10.1101/example",
    });
  });

  it("keeps the last author of a very long list", async () => {
    const author = Array.from({ length: 80 }, (_, index) => ({ family: `Author ${index + 1}` }));
    crossrefAnswers({ DOI: "10.1000/many", title: ["Many"], author });
    const { authors } = await lookUpDoi("10.1000/many");
    expect(authors).toHaveLength(50);
    expect(authors.at(-1)).toBe("Author 80");
  });

  it("asks DataCite about a DOI Crossref does not know, such as arXiv's", async () => {
    const attributes = {
      doi: "10.48550/arxiv.1706.03762",
      titles: [{ title: "Attention Is All You Need" }],
      creators: [
        { name: "Vaswani, Ashish", nameType: "Personal", givenName: "Ashish", familyName: "Vaswani" },
        { name: "Shazeer, Noam", nameType: "Personal" },
        { name: "Example Lab, Inc.", nameType: "Organizational" },
      ],
      publisher: "arXiv",
      publicationYear: 2017,
      types: { resourceTypeGeneral: "Preprint" },
      container: {},
    };
    const fetchMock = vi.fn(async (url: string) =>
      url.startsWith("https://api.crossref.org/")
        ? new Response("Resource not found.", { status: 404 })
        : new Response(JSON.stringify({ data: { attributes } })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const source = await lookUpDoi("10.48550/arXiv.1706.03762");
    expect(source).toMatchObject({
      type: "WEBSITE",
      title: "Attention Is All You Need",
      authors: ["Vaswani, Ashish", "Shazeer, Noam", "Example Lab Inc."],
      year: "2017",
      container: "arXiv",
      doi: "",
      url: "https://doi.org/10.48550/arxiv.1706.03762",
    });
    expect(sourceSchema.safeParse(source).success).toBe(true);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://api.crossref.org/works/10.48550%2FarXiv.1706.03762",
      "https://api.datacite.org/dois/10.48550%2FarXiv.1706.03762",
    ]);
  });

  it("says when the DOI is unknown, and when the registry cannot be asked", async () => {
    crossrefAnswers({}, 404);
    await expect(lookUpDoi("10.1000/none")).rejects.toBeInstanceOf(NotFoundError);
    crossrefAnswers({}, 429);
    await expect(lookUpDoi("10.1000/busy")).rejects.toBeInstanceOf(ServiceUnavailableError);
    crossrefAnswers({ unexpected: true });
    await expect(lookUpDoi("10.1000/odd")).rejects.toBeInstanceOf(ServiceUnavailableError);
  });
});
