"""Stored documents (the editor's ProseMirror JSON) as plain text with light Markdown."""

import json
from typing import Any

from app.roadmap import is_roadmap, roadmap_text


def document_text(root: Any) -> str:
    if not isinstance(root, dict):
        return ""
    nodes = root.get("content") or []
    if is_roadmap(nodes):
        return roadmap_text(nodes)
    blocks = (_block(node, "") for node in nodes)
    return "\n\n".join(block for block in blocks if block)


def _block(node: dict, indent: str) -> str:
    kind = node.get("type")
    children = node.get("content") or []

    if kind == "heading":
        level = int((node.get("attrs") or {}).get("level") or 1)
        return f"{'#' * level} {_inline(node)}"
    if kind == "resumeEntry":
        # A job, degree or project; the frontend's resume/entries.ts writes the same.
        attrs = node.get("attrs") or {}
        details = [str(attrs.get(name) or "") for name in ("organisation", "place", "dates")]
        return f"### {' | '.join([_inline(node), *details])}"
    if kind in ("bulletList", "orderedList", "taskList", "requirementList"):
        lines = []
        for index, item in enumerate(children, start=1):
            if kind == "requirementList":
                marker = f"- {_requirement_label(item.get('attrs') or {})}"
            elif kind == "orderedList":
                marker = f"{index}."
            elif kind == "taskList":
                marker = "- [x]" if (item.get("attrs") or {}).get("checked") else "- [ ]"
            else:
                marker = "-"
            first, *rest = item.get("content") or [{}]
            lines.append(f"{indent}{marker} {_block(first, '')}")
            lines.extend(_block(child, indent + "  ") for child in rest)
        return "\n".join(lines)
    if kind == "blockquote":
        text = "\n\n".join(_block(child, "") for child in children)
        return "\n".join(f"> {line}" for line in text.split("\n"))
    if kind == "codeBlock":
        return f"```\n{_inline(node)}\n```"
    if kind == "table":
        return _table(children)
    if kind == "horizontalRule":
        return "---"
    if kind == "tableCaption":
        return f"{indent}Table: {_inline(node)}"
    if kind == "paragraph":
        return indent + _inline(node)
    if children:
        return "\n".join(_block(child, indent) for child in children)
    return _inline(node)


PRIORITIES = {"MUST": "Must", "SHOULD": "Should", "COULD": "Could"}
STATUSES = {"TODO": "to do", "IN_PROGRESS": "in progress", "DONE": "done"}


def _requirement_label(attrs: dict) -> str:
    """`R2 (Must, in progress)`; the frontend's prd/requirements.ts writes and reads the same."""
    number = attrs.get("number")
    priority = PRIORITIES.get(str(attrs.get("priority")), "Must")
    status = STATUSES.get(str(attrs.get("status")), "to do")
    return f"R{number if isinstance(number, int) else '?'} ({priority}, {status})"


def _table(rows: list[dict]) -> str:
    """A Markdown table; the frontend's editor-bridge.ts writes the open document the same way."""

    def line(cells: list[str]) -> str:
        return f"| {' | '.join(cells)} |"

    lines = [line([_cell(cell) for cell in row.get("content") or []]) for row in rows]
    lines.insert(1, line(["---"] * len(rows[0].get("content") or []) if rows else []))
    return "\n".join(lines)


def _cell(cell: dict) -> str:
    text = " ".join(_block(child, "") for child in cell.get("content") or [])
    return " ".join(text.split()).replace("|", "\\|")


def _inline(node: dict) -> str:
    if node.get("type") == "text":
        return node.get("text") or ""
    if node.get("type") == "hardBreak":
        return "\n"
    if node.get("type") == "citation":
        return _citation((node.get("attrs") or {}).get("cites"))
    if node.get("type") in ("math", "equation"):
        # The frontend's paper/math.ts writes the same.
        latex = (node.get("attrs") or {}).get("latex") or ""
        return f"${latex}$" if node["type"] == "math" else f"$$\n{latex}\n$$"
    return "".join(_inline(child) for child in node.get("content") or [])


def _citation(saved: Any) -> str:
    """`[@lecun2015deep, p. 5]`; the frontend's paper/cites.ts writes and reads the same."""
    try:
        cites = [(cite["id"], cite.get("page")) for cite in json.loads(saved)]
    except (TypeError, ValueError, KeyError, AttributeError):
        return ""
    return f"[{'; '.join(f'@{key}, p. {page}' if page else f'@{key}' for key, page in cites)}]"
