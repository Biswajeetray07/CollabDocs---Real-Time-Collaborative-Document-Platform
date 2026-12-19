"""Stored documents (the editor's ProseMirror JSON) as plain text with light Markdown."""

from typing import Any


def document_text(root: Any) -> str:
    if not isinstance(root, dict):
        return ""
    blocks = (_block(node, "") for node in root.get("content") or [])
    return "\n\n".join(block for block in blocks if block)


def _block(node: dict, indent: str) -> str:
    kind = node.get("type")
    children = node.get("content") or []

    if kind == "heading":
        level = int((node.get("attrs") or {}).get("level") or 1)
        return f"{'#' * level} {_inline(node)}"
    if kind in ("bulletList", "orderedList", "taskList"):
        lines = []
        for index, item in enumerate(children, start=1):
            if kind == "orderedList":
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
    if kind == "horizontalRule":
        return "---"
    if kind == "paragraph":
        return indent + _inline(node)
    if children:
        return "\n".join(_block(child, indent) for child in children)
    return _inline(node)


def _inline(node: dict) -> str:
    if node.get("type") == "text":
        return node.get("text") or ""
    if node.get("type") == "hardBreak":
        return "\n"
    return "".join(_inline(child) for child in node.get("content") or [])
