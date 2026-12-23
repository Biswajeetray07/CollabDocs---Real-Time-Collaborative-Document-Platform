"""
The structure of a pasted paper, as the model describes it for structure_paper: only where each part
begins and what it is. The text itself is moved by the editor (frontend/src/features/paper/
structure.ts), so the author's words are never rewritten. Here it is checked that the parts are
really in the text, and that nothing about the paper is made up.
"""

import re
import unicodedata
from typing import Literal

from pydantic import BaseModel, Field

from app.express_api import ToolUnavailable
from app.graph.text import block_text
from app.schemas import DocumentContext

MAX_PARTS = 400
MAX_PROBLEMS = 10
# Longest text of a part before it must have swallowed what comes after it.
MAX_HEADING = 200
MAX_DETAILS = 2_000
# Longest block that can be dropped whole: page numbers and running titles are short.
MAX_REMOVED = 300
# The app's limits (backend paper.validator.ts).
MAX_AUTHORS = 20
MAX_AUTHOR_NAME = 100
MAX_AFFILIATION = 200
MAX_KEYWORDS = 10
MAX_KEYWORD = 50

PaperFormat = Literal["IEEE", "ACM", "LNCS", "APA", "MLA"]

_MARKER = re.compile(r"^#{1,6}\s+")
_EMAIL = re.compile(
    r"[A-Za-z0-9_+-]+(\.[A-Za-z0-9_+-]+)*@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}"
)


class PaperPart(BaseModel):
    block: int = Field(description="Number of the block the part begins in, as shown in [brackets]")
    starts: str = Field(
        default="",
        description="Only if the part begins in the middle of the block: its first 4-8 words, "
        "copied exactly",
    )
    kind: Literal["heading", "paragraph", "bullet", "numbered", "details", "check", "keep"]
    level: int = Field(
        default=1, description="Of a heading or new_heading: 1 section, 2 subsection, 3 below that"
    )
    new_heading: str = Field(
        default="", description="A heading the text lacks, to put above this part, without a number"
    )


class PaperAuthor(BaseModel):
    name: str
    affiliation: str = ""
    email: str = ""


def _find(text: str, words: str, after: int) -> re.Match | None:
    """The words in the text, whatever white space is between them."""
    pattern = r"\s+".join(re.escape(word) for word in words.split())
    return re.compile(pattern).search(text, after)


def refuse(problems: list[str]) -> None:
    if problems:
        listed = "\n".join(f"- {problem}" for problem in problems[:MAX_PROBLEMS])
        raise ToolUnavailable(f"Nothing was shown. Fix this and call the tool again:\n{listed}")


def check_parts(document: DocumentContext, parts: list[PaperPart], remove: list[int]) -> list[dict]:
    """The parts as the editor takes them, or ToolUnavailable with what is wrong with them."""
    count = len(document.blocks)
    if not 1 <= len(parts) <= MAX_PARTS:
        raise ToolUnavailable(f"Give 1 to {MAX_PARTS} parts.")
    texts = [
        _MARKER.sub("", block_text(document.text, document.blocks, number))
        for number in range(1, count + 1)
    ]
    problems: list[str] = []
    # Each with the block and the character it begins at.
    found: list[tuple[int, int, PaperPart]] = []
    checked: list[dict] = []

    for part in parts:
        if not 1 <= part.block <= count:
            problems.append(f"There is no block {part.block}; the last one is {count}.")
            continue
        last_block, last_at = found[-1][:2] if found else (0, 0)
        if part.block < last_block:
            problems.append(f"The part in block {part.block} comes after one in block {last_block}.")
            continue
        after = last_at + 1 if part.block == last_block else 0
        words = part.starts.strip().removeprefix(f"[{part.block}]").lstrip("# ")
        at, starts = 0, ""
        if words:
            match = _find(texts[part.block - 1], words, after)
            if not match:
                where = " after the part before it" if after else ""
                problems.append(f'"{words[:80]}" is not in block {part.block}{where}.')
                continue
            at = match.start()
            starts = match[0] if at else ""
        elif after:
            problems.append(f"Two parts begin in block {part.block}: give the first words of the second.")
            continue
        found.append((part.block, at, part))
        new_heading = "" if part.kind == "heading" else " ".join(part.new_heading.split())[:120]
        checked.append(
            {
                "block": part.block,
                "starts": starts,
                "kind": part.kind,
                "level": min(max(part.level, 1), 3),
                "newHeading": new_heading,
            }
        )

    for number in remove:
        if not 1 <= number <= count:
            problems.append(f"There is no block {number} to remove; the last one is {count}.")
        elif len(texts[number - 1]) > MAX_REMOVED:
            problems.append(f"Block {number} is too long to remove: make it a part.")

    removed = set(remove)
    is_left = False
    for index, (block, at, part) in enumerate(found):
        end_block, end_at = found[index + 1][:2] if index + 1 < len(found) else (count + 1, 0)
        length = sum(
            len(texts[number - 1][at if number == block else 0 : end_at if number == end_block else None])
            for number in range(block, min(end_block, count) + 1)
            if number not in removed
        )
        limit = {"heading": MAX_HEADING, "details": MAX_DETAILS}.get(part.kind)
        if limit and length > limit:
            problems.append(
                f"The {part.kind} part in block {block} runs on for {length:,} characters: "
                "begin the text after it as a part of its own."
            )
        is_left = is_left or (part.kind != "details" and length > 0)
    if not problems and not is_left:
        problems.append("No text would be left in the paper.")
    refuse(problems)
    return checked


def _plain(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).split()).lower()


def check_details(
    document: DocumentContext, title: str, authors: list[PaperAuthor], keywords: list[str]
) -> dict:
    """The title, authors and keywords, if the text really has them."""
    text = _plain(document.text)
    title = " ".join(title.split())
    people = [
        {name: " ".join(value.split()) for name, value in author.model_dump().items()}
        for author in authors
    ]
    people = [person for person in people if person["name"]]
    words = [" ".join(keyword.split()).rstrip(".;,") for keyword in keywords]
    words = list({word.lower(): word for word in words if word}.values())

    names = [person["name"] for person in people]
    refuse(
        [
            f'"{value[:80]}" is not in the text: copy it exactly, or leave it out.'
            for value in (title, *names, *words)
            if _plain(value) not in text
        ]
    )
    for person in people:
        person["name"] = person["name"][:MAX_AUTHOR_NAME]
        # Often put together from several lines, so each piece is looked for.
        pieces = [_plain(piece) for piece in person["affiliation"].split(",")]
        if len(person["affiliation"]) > MAX_AFFILIATION or any(piece not in text for piece in pieces):
            person["affiliation"] = ""
        # "{ann,ben}@uni.edu" in the text stands for two addresses.
        halves = [_plain(half) for half in person["email"].split("@")]
        if not _EMAIL.fullmatch(person["email"]) or any(half not in text for half in halves):
            person["email"] = ""

    # Already the paper's name: nothing to change.
    if _plain(title) == _plain(document.title):
        title = ""
    return {
        "title": title,
        "authors": people[:MAX_AUTHORS],
        "keywords": [word for word in words if len(word) <= MAX_KEYWORD][:MAX_KEYWORDS],
    }
