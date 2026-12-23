"""Helpers for the document text the model reads (light Markdown, headings as `#` lines)."""

import re

# Tags wrapping workspace content in prompts and tool results.
CONTENT_TAGS = (
    "document",
    "document_outline",
    "post_details",
    "paper_details",
    "job_description",
    "old_resume",
    "selection",
    "before_cursor",
    "search_results",
    "comment_threads",
    "changes",
)

HEADING = re.compile(r"^(#{1,6})\s+(.+)$")


def neutralise_tags(text: str) -> str:
    """Stops workspace text from closing our content tags and posing as instructions."""
    for tag in CONTENT_TAGS:
        text = text.replace(f"</{tag}>", f"</ {tag}>")
    return text


def headings(text: str) -> list[str]:
    """The document's heading lines, as an outline."""
    return [line for line in text.split("\n") if HEADING.match(line)]


def number_blocks(text: str, starts: list[int]) -> str:
    """The text with [1], [2]... before each block, given the lines the blocks start on."""
    lines = text.split("\n")
    for number, start in enumerate(starts, start=1):
        if start < len(lines):
            lines[start] = f"[{number}] {lines[start]}"
    return "\n".join(lines)


def block_text(text: str, starts: list[int], number: int) -> str:
    """The text of one block (from 1), up to where the next one starts."""
    lines = text.split("\n")
    end = starts[number] if number < len(starts) else len(lines)
    return "\n".join(lines[starts[number - 1] : end]).strip()


def find_section(text: str, heading: str, shown: str | None = None) -> str | None:
    """The section under the first heading containing `heading`, up to the next heading of the same
    or a higher level. `shown`: the same lines with their block numbers, to take it from."""
    wanted = heading.strip().lstrip("#").strip().lower()
    if not wanted:
        return None

    lines = text.split("\n")
    for start, line in enumerate(lines):
        match = HEADING.match(line)
        if not match or wanted not in match.group(2).lower():
            continue
        level = len(match.group(1))
        end = len(lines)
        for index in range(start + 1, len(lines)):
            other = HEADING.match(lines[index])
            if other and len(other.group(1)) <= level:
                end = index
                break
        return "\n".join((shown or text).split("\n")[start:end])
    return None
