"""
A tool call while the model is still writing it. A whole draft is one long call, checked and shown
when it is complete; until then the panel gets what is there so far, to show it being written.
"""

from dataclasses import dataclass
from typing import Any

from langchain_core.utils.json import parse_partial_json

# What is sent as soon as such a call begins, before the model has written it out.
LONG_CALLS = {
    "propose_roadmap": "Drafting the roadmap",
    "propose_edits": "Preparing the changes",
    "propose_post_details": "Writing suggestions for the post",
    "structure_paper": "Working out the structure of the text",
    "read_references": "Checking the references against your list",
    "suggest_searches": "Choosing words to search for",
    "ask_user": "Checking something with you first",
}
# A call is read again after this many new characters: often enough to look alive.
READ_EVERY = 200


@dataclass
class _Call:
    name: str
    args: str = ""
    read: int = 0  # characters of `args` read so far
    shown: int = 0  # edits sent so far


class LiveCalls:
    """The calls in one reply of the agent. `can_edit`: whether changes to the open document can be
    proposed, `can_draft`: whether topics for the open roadmap can."""

    def __init__(self, can_edit: bool, can_draft: bool) -> None:
        self._can_edit = can_edit
        self._can_draft = can_draft
        self._calls: dict[int, _Call] = {}
        self.announced: set[str] = set()

    def feed(self, chunks: list[dict]) -> list[tuple[str, dict]]:
        """The events for the panel, as (name, data)."""
        events: list[tuple[str, dict]] = []
        for chunk in chunks:
            index = chunk.get("index") or 0
            name = chunk.get("name")
            if name:
                self._calls[index] = _Call(name)
                if name in LONG_CALLS and name not in self.announced:
                    self.announced.add(name)
                    events.append(("step", {"text": LONG_CALLS[name]}))
            call = self._calls.get(index)
            if call is None:
                continue
            call.args += chunk.get("args") or ""
            if len(call.args) - call.read >= READ_EVERY:
                call.read = len(call.args)
                written = self._written(call)
                if written:
                    events.append(("writing", written))
        return events

    def _written(self, call: _Call) -> dict | None:
        if not (call.name == "propose_edits" and self._can_edit) and not (
            call.name == "propose_roadmap" and self._can_draft
        ):
            return None
        try:
            args = parse_partial_json(call.args)
        except ValueError:
            return None
        if not isinstance(args, dict):
            return None
        if call.name == "propose_roadmap":
            roadmap = _roadmap(args)
            return {"roadmap": roadmap} if roadmap["phases"] else None

        edits = _edits(args)
        if not edits:
            return None
        # The last one sent may have grown since; those before it are complete.
        start = max(call.shown - 1, 0)
        call.shown = len(edits)
        return {"from": start, "edits": edits[start:]}


def _dicts(value: Any) -> list[dict]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _edits(args: dict) -> list[dict]:
    """The changes so far. Of the last one the number may be cut ("1" of "12"), until its text,
    which comes after it, has begun."""
    given = _dicts(args.get("edits"))
    edits = []
    for position, edit in enumerate(given):
        action, block = edit.get("action"), edit.get("block")
        if action not in ("replace", "delete", "insert_after") or not isinstance(block, int):
            continue
        if position == len(given) - 1 and "text" not in edit:
            continue
        text = str(edit.get("text") or "").strip().removeprefix(f"[{block}]").strip()
        edits.append({"action": action, "block": block, "text": "" if action == "delete" else text})
    return edits


def _roadmap(args: dict) -> dict:
    """The draft so far, in the form propose_roadmap gives it (links come with the whole)."""

    def line(value: Any) -> str:
        return " ".join(str(value or "").split())

    def written(items: Any) -> list[dict]:
        return [
            {"title": line(item["title"]), "description": line(item.get("description")), "links": []}
            for item in _dicts(items)
            if line(item.get("title"))
        ]

    phases = []
    for phase in _dicts(args.get("phases")):
        given = [topic for topic in _dicts(phase.get("topics")) if line(topic.get("title"))]
        topics = [
            {**shown, "subtopics": written(topic.get("subtopics"))}
            for topic, shown in zip(given, written(given))
        ]
        if topics:
            phases.append({"title": line(phase.get("title")), "topics": topics})
    return {"underTopic": line(args.get("under_topic")) or None, "phases": phases}
