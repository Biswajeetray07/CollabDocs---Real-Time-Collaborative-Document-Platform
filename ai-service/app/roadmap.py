"""
A stored roadmap (the board's items, see the frontend's features/roadmap/model.ts) as text for
the model. The open board arrives as text the frontend wrote (features/roadmap/board-text.ts):
keep both in the same format, or comparing it with a saved version shows changes nobody made.
"""

import re
from typing import Any

BOARD_ITEMS = frozenset({"topic", "note", "label", "section"})

STATUS = {"TODO": "to do", "IN_PROGRESS": "in progress", "DONE": "done", "SKIPPED": "skipped"}

# Sizes on the board: what is in a section is decided by where its middle lies.
TOPIC_SIZE = {"MAIN": (224, 56), "SUB": (192, 44)}
NOTE_SIZE = (176, 176)
LABEL_SIZE = (120, 36)
MIN_SECTION_SIZE = (200, 120)

LINK_URL = re.compile(r"(https?|mailto):", re.IGNORECASE)
MAX_LINKS = 20


# A topic's line in the text below.
TOPIC_LINE = re.compile(r"^- (.+) \((?:main topic|subtopic), [a-z ]+\)$", re.MULTILINE)


def find_topic(text: str, title: str) -> str | None:
    """The title of a topic of the open board (given as text), as it is written there."""
    wanted = _line(title).casefold()
    return next((found for found in TOPIC_LINE.findall(text) if found.casefold() == wanted), None)


def is_roadmap(nodes: list) -> bool:
    return any(isinstance(node, dict) and node.get("type") in BOARD_ITEMS for node in nodes)


def _number(value: Any) -> float:
    is_number = isinstance(value, (int, float)) and not isinstance(value, bool)
    return value if is_number else 0


def _line(value: Any) -> str:
    return " ".join(value.split()) if isinstance(value, str) else ""


def _by_place(items: list[dict]) -> list[dict]:
    return sorted(items, key=lambda item: (_number(item.get("y")), _number(item.get("x"))))


def _kind(topic: dict) -> str:
    return "SUB" if topic.get("kind") == "SUB" else "MAIN"


def _status(topic: dict) -> str:
    return topic.get("status") if topic.get("status") in STATUS else "TODO"


def _links(value: Any) -> list[tuple[str, str]]:
    """The links the board shows: web and mail addresses only."""
    links = [link for link in value if isinstance(link, dict)] if isinstance(value, list) else []
    shown = [
        (_line(link.get("label")), _line(link["url"]))
        for link in links
        if isinstance(link.get("url"), str) and LINK_URL.match(link["url"])
    ]
    return shown[:MAX_LINKS]


def _progress(topics: list[dict]) -> str:
    done = sum(_status(topic) == "DONE" for topic in topics)
    skipped = sum(_status(topic) == "SKIPPED" for topic in topics)
    text = f"{done} of {len(topics) - skipped} topics done"
    return f"{text}, {skipped} skipped" if skipped else text


def _section_size(section: dict) -> tuple[float, float]:
    return (
        max(MIN_SECTION_SIZE[0], _number(section.get("width"))),
        max(MIN_SECTION_SIZE[1], _number(section.get("height"))),
    )


def _is_in(section: dict, item: dict, size: tuple[float, float]) -> bool:
    left, top = _number(section.get("x")), _number(section.get("y"))
    width, height = _section_size(section)
    x = _number(item.get("x")) + size[0] / 2
    y = _number(item.get("y")) + size[1] / 2
    return left <= x <= left + width and top <= y <= top + height


def roadmap_text(nodes: list) -> str:
    items: dict[str, list[dict]] = {kind: [] for kind in (*BOARD_ITEMS, "connection")}
    seen: set[str] = set()
    for node in nodes:
        if not isinstance(node, dict) or node.get("type") not in items:
            continue
        attrs = node.get("attrs")
        item_id = attrs.get("id") if isinstance(attrs, dict) else None
        if not isinstance(item_id, str) or not item_id or item_id in seen:
            continue
        seen.add(item_id)
        items[node["type"]].append(attrs)

    topics = _by_place(items["topic"])
    titles = {topic["id"]: _line(topic.get("title")) or "Untitled topic" for topic in topics}
    leads_to: dict[str, list[str]] = {}
    for line in items["connection"]:
        source, target = line.get("source"), line.get("target")
        if source != target and source in titles and target in titles:
            leads_to.setdefault(source, []).append(titles[target])

    def topic_lines(topic: dict) -> str:
        kind = "subtopic" if _kind(topic) == "SUB" else "main topic"
        lines = [f"- {titles[topic['id']]} ({kind}, {STATUS[_status(topic)]})"]
        if about := _line(topic.get("description")):
            lines.append(f"  About: {about}")
        for label, url in _links(topic.get("links")):
            lines.append(f"  Link: {label} {url}" if label else f"  Link: {url}")
        if topic["id"] in leads_to:
            lines.append(f"  Leads to: {', '.join(leads_to[topic['id']])}")
        return "\n".join(lines)

    entries = [(topic, TOPIC_SIZE[_kind(topic)], topic_lines(topic)) for topic in topics]
    for kind, size, name in (("note", NOTE_SIZE, "Note"), ("label", LABEL_SIZE, "Text")):
        for item in _by_place(items[kind]):
            if text := _line(item.get("text")):
                entries.append((item, size, f"- {name}: {text}"))

    if not entries and not items["section"]:
        return ""

    # Everything is listed once, under the smallest section it lies on.
    sections = _by_place(items["section"])
    smallest_first = sorted(sections, key=lambda s: _section_size(s)[0] * _section_size(s)[1])
    listed: dict[str | None, list[str]] = {}
    for item, size, text in entries:
        home = next((s["id"] for s in smallest_first if _is_in(s, item, size)), None)
        listed.setdefault(home, []).append(text)

    blocks = [f"Roadmap: {_progress(topics)}."]
    for section in sections:
        inside = [topic for topic in topics if _is_in(section, topic, TOPIC_SIZE[_kind(topic)])]
        title = _line(section.get("title")) or "Untitled section"
        blocks.append(
            "\n".join([f"## {title}", f"({_progress(inside)})", *listed.get(section["id"], [])])
        )
    if None in listed:
        heading = ["## Not in a section"] if sections else []
        blocks.append("\n".join([*heading, *listed[None]]))
    return "\n\n".join(blocks)
