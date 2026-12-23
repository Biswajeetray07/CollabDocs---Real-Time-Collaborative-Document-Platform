"""
The typed list of references of a paper, as the model takes it apart for read_references. Here each
field is looked for in the entry it came from, and left out if it is not there, so nothing about a
source is ever guessed. The app adds the sources and links the citations
(frontend/src/features/paper/link-references.ts).
"""

import re
import unicodedata
from bisect import bisect_left, bisect_right
from typing import Literal

from pydantic import BaseModel, Field

from app.graph.paper_structure import refuse
from app.graph.prompts import MAX_REFERENCES
from app.graph.text import HEADING, block_text
from app.schemas import DocumentContext

# The app's limits (backend paper.validator.ts).
MAX_AUTHORS = 50
MAX_AUTHOR = 150
MAX_TITLE = 500
LIMITS = {
    "container": 300,
    "publisher": 200,
    "year": 50,
    "volume": 50,
    "issue": 50,
    "pages": 50,
    "edition": 50,
}
MAX_DOI = 200
MAX_URL = 2_000
# This many letters of an entry in none of its fields: it may hold a second one.
MAX_UNREAD = 150
MAX_ORIGINAL = 1_000

# As the app knows the heading (frontend paper-parts.ts).
_TITLES = ("references", "works cited", "bibliography")
# "[7]" or "7." at the start of an entry, also inside a list item.
_NUMBER = re.compile(r"\s*(?:(?:[-*]|\d{1,3}\.)\s+)?\[(\d{1,3})\]|\s*(\d{1,3})[.)]\s")
_NUMBER_INSIDE = re.compile(r"\s(\[\d{1,3}\]|\d{1,3}[.)](?=\s))")
_BRACKETS = re.compile(r"(?:^|\s)\[(\d{1,3})\]")
_LABEL = re.compile(r"^(?:pp?|vol|no)\.\s*", re.IGNORECASE)
_DOI = re.compile(r"10\.\d{4,9}/\S+")
_DOI_LINK = re.compile(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", re.IGNORECASE)
_URL = re.compile(r"https?://[^\s/]+\.[^\s]+", re.IGNORECASE)


class FoundReference(BaseModel):
    block: int = Field(description="Number of the block the entry begins in, as shown in [brackets]")
    title: str = Field(description="Of the article, paper, book or page itself")
    type: Literal["ARTICLE", "CONFERENCE", "BOOK", "WEBSITE"]
    authors: list[str] = Field(default=[], description='Each as "Surname, First names or initials"')
    year: str = ""
    container: str = Field(default="", description="The journal, proceedings, book or website it is in")
    volume: str = ""
    issue: str = ""
    pages: str = ""
    publisher: str = ""
    edition: str = ""
    doi: str = ""
    url: str = ""
    accessed: str = Field(default="", description="The day a web page was read, as YYYY-MM-DD")


def reference_list(document: DocumentContext) -> tuple[int, DocumentContext] | None:
    """The blocks under the "References" heading as a document of their own, and how many blocks
    come before them. None if there is no such heading, or nothing under it."""
    lines = document.text.split("\n")
    starts = [start for start in document.blocks if start < len(lines)]
    first, end = None, len(starts)
    for index, start in enumerate(starts):
        heading = HEADING.match(lines[start])
        if first is None:
            if heading and heading[2].strip().lower() in _TITLES:
                first = index + 1
        elif heading:
            end = index
            break
    if first is None or first == end:
        return None
    offset = starts[first]
    text = lines[offset : starts[end] if end < len(starts) else None]
    blocks = [start - offset for start in starts[first:end]]
    nothing_else = {"selection": None, "before_cursor": None, "paper": None}
    only = {"text": "\n".join(text), "blocks": blocks, **nothing_else}
    return first, document.model_copy(update=only)


def _letters(text: str) -> tuple[str, list[int]]:
    """Only the letters and digits, without accents and in lower case, and where each of them is:
    copying from a PDF breaks words, and changes spaces, hyphens and quotes."""
    letters: list[str] = []
    places: list[int] = []
    for place, character in enumerate(text):
        for letter in unicodedata.normalize("NFKD", character).casefold():
            if letter.isalnum():
                letters.append(letter)
                places.append(place)
    return "".join(letters), places


class _Entry:
    """The text of one entry, to look its fields up in."""

    def __init__(self, text: str, title: str) -> None:
        self.text = text
        self.letters, self.places = _letters(text)
        # Where the title ends, in letters and in the text.
        self.title_letters = self.letters.find(title) + len(title)
        self.title_end = self.places[self.title_letters - 1] + 1
        # How far the fields found so far reach, and how many letters they have.
        self.end = self.title_end
        self.read = len(title)

    def has(self, value: str, after_title: bool = True, whole_numbers: bool = True) -> bool:
        """Whether the value is there, first looking after the title (where all but the authors
        stand); "3" is not in "30". Marks what it found as read."""
        wanted = _letters(value)[0]
        if not wanted:
            return False
        if value.isdigit():
            pattern = re.compile(rf"(?<!\d){value}(?!\d)")
            found = pattern.search(self.text, self.title_end) or pattern.search(self.text)
            if not found:
                return False
            end = found.end()
        else:
            at = self.letters.find(wanted, self.title_letters) if after_title else -1
            at = at if at != -1 else self.letters.find(wanted)
            numbers = re.findall(r"\d+", value) if whole_numbers else []
            if at == -1 or not all(
                re.search(rf"(?<!\d){number}(?!\d)", self.text) for number in numbers
            ):
                return False
            end = self.places[at + len(wanted) - 1] + 1
        self.end = max(self.end, end)
        self.read += len(wanted)
        return True


def _authors(entry: _Entry, names: list[str]) -> list[str]:
    kept = []
    for name in names:
        surname, _, given = (" ".join(part.split()) for part in name.partition(","))
        if _letters(surname)[0] in ("etal", "others", "andothers"):
            continue
        if not entry.has(surname, after_title=False):
            continue
        # A first name the entry does not give (only "A.") would be a guess.
        if given and all(_letters(word)[0] in entry.letters for word in given.split()):
            entry.read += len(_letters(given)[0])
            surname = f"{surname}, {given}"
        kept.append(surname[:MAX_AUTHOR])
    return kept[:MAX_AUTHORS]


def _links(entry: _Entry, doi: str, url: str) -> tuple[str, str]:
    doi, url = ("".join(link.split()).rstrip(".,;") for link in (doi, url))
    if _DOI_LINK.match(url):
        doi, url = doi or url, ""
    doi = _DOI_LINK.sub("", doi)
    if len(doi) > MAX_DOI or not _DOI.fullmatch(doi) or not entry.has(doi, whole_numbers=False):
        doi = ""
    if len(url) > MAX_URL or not _URL.fullmatch(url) or not entry.has(url, whole_numbers=False):
        url = ""
    return doi, url


def _accessed(entry: _Entry, date: str) -> str:
    match = re.fullmatch(r"(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])", date.strip())
    if not match:
        return ""
    day = re.search(rf"(?<!\d)0?{int(match[3])}(?!\d)", entry.text)
    return match[0] if day and entry.has(match[1]) else ""


def _source(entry: _Entry, reference: FoundReference, title: str) -> dict:
    fields = {}
    for name, limit in LIMITS.items():
        value = _LABEL.sub("", " ".join(getattr(reference, name).split()))
        if name == "year":
            # The format writes "n.d." itself, and the letter in "2015a".
            value = re.sub(r"^(\d{4})[a-z]$", r"\1", value) if re.search(r"\d", value) else ""
        fields[name] = value if len(value) <= limit and entry.has(value) else ""
    doi, url = _links(entry, reference.doi, reference.url)
    return {
        **fields,
        "type": reference.type,
        "title": title[:MAX_TITLE],
        "authors": _authors(entry, reference.authors),
        "doi": doi,
        "url": url,
        "accessed": _accessed(entry, reference.accessed),
    }


def check_references(
    document: DocumentContext, first: int, references: list[FoundReference]
) -> list[dict]:
    """The entries as the app takes them, or ToolUnavailable with what is wrong with them.
    `document` and `first` come from reference_list; the blocks given back are the paper's."""
    count = len(document.blocks)
    if not 1 <= len(references) <= MAX_REFERENCES:
        refuse([f"Give 1 to {MAX_REFERENCES} entries, in whole blocks."])
    texts = [block_text(document.text, document.blocks, number) for number in range(1, count + 1)]
    text = "\n".join(texts)
    offsets = [0]
    for block in texts:
        offsets.append(offsets[-1] + len(block) + 1)
    letters, places = _letters(text)

    problems: list[str] = []
    # Of each entry: itself, its title in letters, and where its title begins and ends in the text.
    found: list[tuple[FoundReference, str, int, int]] = []
    for index, reference in enumerate(references):
        name = f'"{reference.title[:80]}"'
        if not 1 <= reference.block <= count:
            problems.append(f"There is no block {reference.block}; the last one is {count}.")
            continue
        if found and reference.block < found[-1][0].block:
            problems.append(f"{name} comes after an entry of a later block: keep their order.")
            continue
        later = (other.block for other in references[index + 1 :] if other.block > reference.block)
        limit = offsets[min(next(later, count + 1), count + 1) - 1]
        begin = max(offsets[reference.block - 1], found[-1][3] if found else 0)
        title = _letters(reference.title)[0]
        at = letters.find(title, bisect_left(places, begin), bisect_left(places, limit))
        if not title or at == -1:
            problems.append(f"The title {name} is not in block {reference.block}: copy it exactly.")
            continue
        found.append((reference, title, places[at], places[at + len(title) - 1] + 1))

    # Where each entry begins and ends. Inside a block they are told apart by their numbers;
    # without numbers, what stands between two titles can belong to either.
    begins: list[int] = []
    ends: list[int] = []
    for index, (reference, _, title_at, _) in enumerate(found):
        begin = end = offsets[reference.block - 1]
        shares = index > 0 and found[index - 1][0].block == reference.block
        if shares:
            begin, end = found[index - 1][3], title_at
        if shares or not _NUMBER.match(text, begin):
            for number in _NUMBER_INSIDE.finditer(text, begin, title_at):
                begin = end = number.start(1)
        begins.append(begin)
        if index > 0:
            ends.append(end)
    ends.append(len(text))

    checked: list[dict] = []
    for (reference, title, _, _), begin, end in zip(found, begins, ends):
        entry = _Entry(text[begin:end], title)
        source = _source(entry, reference, " ".join(reference.title.split()).rstrip("."))
        # What no field reaches is left in the paper: it may be something else.
        last = bisect_right(offsets, begin + entry.end - 1)
        own = text[begin : min(end, offsets[last] - 1)].strip()
        number = _NUMBER.match(own)
        checked.append(
            {
                "number": int(number[1] or number[2]) or None if number else None,
                "blocks": [first + block for block in range(reference.block, last + 1)],
                "original": " ".join(own.split())[:MAX_ORIGINAL],
                "isLong": len(_letters(own)[0]) - entry.read > MAX_UNREAD,
                "source": source,
            }
        )

    # A block goes from the paper as a whole, so an entry in it that was missed would be lost.
    numbers = {entry["number"] for entry in checked}
    for block in sorted({block - first for entry in checked for block in entry["blocks"]}):
        for number in _BRACKETS.findall(texts[block - 1]):
            if int(number) not in numbers:
                problems.append(f"Entry [{number}] in block {block} is missing.")
    refuse(problems)
    return checked
