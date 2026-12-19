"""Helpers for the document text the model reads (light Markdown, headings as `#` lines)."""

import re

# Tags wrapping workspace content in prompts and tool results.
CONTENT_TAGS = (
    "document",
    "document_outline",
    "selection",
    "before_cursor",
    "search_results",
    "comment_threads",
    "changes",
)

_HEADING = re.compile(r"^(#{1,6})\s+(.+)$")


def neutralise_tags(text: str) -> str:
    """Stops workspace text from closing our content tags and posing as instructions."""
    for tag in CONTENT_TAGS:
        text = text.replace(f"</{tag}>", f"</ {tag}>")
    return text


def headings(text: str) -> list[str]:
    """The document's heading lines, as an outline."""
    return [line for line in text.split("\n") if _HEADING.match(line)]


def find_section(text: str, heading: str) -> str | None:
    """The section under the first heading containing `heading`, up to the next heading of the same or a higher level."""
    wanted = heading.strip().lstrip("#").strip().lower()
    if not wanted:
        return None

    lines = text.split("\n")
    for start, line in enumerate(lines):
        match = _HEADING.match(line)
        if not match or wanted not in match.group(2).lower():
            continue
        level = len(match.group(1))
        end = len(lines)
        for index in range(start + 1, len(lines)):
            other = _HEADING.match(lines[index])
            if other and len(other.group(1)) <= level:
                end = index
                break
        return "\n".join(lines[start:end])
    return None
