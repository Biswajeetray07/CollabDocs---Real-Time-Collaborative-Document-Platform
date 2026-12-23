"""
Roadmap drafts written as text. The panel sends an earlier draft back that way (the frontend's
features/assistant/chat-store.ts contentOf), and a model sometimes writes one instead of calling
propose_roadmap. Both become the tool call they stand for, so the model sees (and copies) calls,
and a draft always gets its outline and button.

    A note
    <proposed_roadmap>
    Under the topic: Docker
    ## Phase
    - Topic | description | [Document](/w/…/d/…)
      - Subtopic | description
    </proposed_roadmap>

Proposed edits come back the same way, as the summary and one JSON object per change, with what the
user did with it (edits_call); suggested titles, summary and tags as the note and one JSON object
(details_call).
"""

import json
import re

# The end may be missing: long messages are cut.
_DRAFT = re.compile(r"<proposed_roadmap>(.*?)(?:</proposed_roadmap>|\Z)", re.DOTALL)
_THINKING = re.compile(r"<think>.*?</think>", re.DOTALL)
_PARENT = "Under the topic:"
_LINK = re.compile(r"^\[.*\]\(/w/[^/]+/d/([^/)]+)\)$")


def draft_call(text: str, call_id: str) -> dict | None:
    """The propose_roadmap call a text stands for, or None if there is no draft in it."""
    found = _DRAFT.search(text)
    if not found:
        return None

    under_topic = None
    phases: list[dict] = []
    for line in found[1].splitlines():
        words = line.strip()
        if words.startswith(_PARENT):
            under_topic = words.removeprefix(_PARENT).strip()
        elif words.startswith("#"):
            phases.append({"title": words.lstrip("#").strip(), "topics": []})
        elif words.startswith(("- ", "* ")):
            if not phases:
                phases.append({"title": "", "topics": []})
            topics = phases[-1]["topics"]
            is_subtopic = line[0].isspace() and topics
            if is_subtopic:
                topics[-1]["subtopics"].append(_topic(words[2:]))
            else:
                topics.append({**_topic(words[2:]), "subtopics": []})

    phases = [phase for phase in phases if phase["topics"]]
    if not phases:
        return None
    note = _THINKING.sub("", text[: found.start()]).strip()
    args = {"note": note, "phases": phases, "under_topic": under_topic}
    return {"name": "propose_roadmap", "args": args, "id": call_id}


_OUTCOMES = {
    "pending": "still waiting for the user, not made",
    "accepted": "accepted and made",
    "rejected": "rejected",
    "outdated": "not made, because that text was changed in the meantime",
    "replaced": "not made, replaced by a newer proposal",
}


def edits_call(text: str, call_id: str) -> tuple[dict, str] | None:
    """The propose_edits call a text stands for and what came of it, or None if there is none."""
    summary, tag, rest = text.partition("<proposed_edits>")
    if not tag:
        return None
    edits: list[dict] = []
    outcomes: list[str] = []
    for line in rest.splitlines():
        try:
            edit = json.loads(line)
        except ValueError:  # the closing tag, or a line cut by the length limit
            continue
        if not isinstance(edit, dict):
            continue
        action, block = edit.get("action"), edit.get("block")
        edits.append({"action": action, "block": block, "text": edit.get("text") or ""})
        was = f' ("{edit["was"]}")' if edit.get("was") else ""
        outcome = _OUTCOMES.get(edit.get("state"), "not made")
        outcomes.append(f"- {action} {block}{was}: {outcome}")
    if not edits:
        return None
    result = (
        "What the user did with each change:\n" + "\n".join(outcomes) + "\nThe block numbers and "
        "texts above are from before, and long texts are cut. Use the document as it is now."
    )
    args = {"summary": summary.strip(), "edits": edits}
    return {"name": "propose_edits", "args": args, "id": call_id}, result


def details_call(text: str, call_id: str) -> tuple[dict, str] | None:
    """The propose_post_details call a text stands for and its result, or None if there is none."""
    note, tag, rest = text.partition("<proposed_details>")
    try:
        details = json.loads(rest.partition("</proposed_details>")[0]) if tag else None
    except ValueError:
        details = None
    if not isinstance(details, dict):
        return None
    result = (
        "The suggestions were shown to the user. The post's title, summary and tags as they are now "
        "come with the document."
    )
    args = {"note": note.strip(), **{name: details.get(name) for name in ("titles", "summary", "tags")}}
    return {"name": "propose_post_details", "args": args, "id": call_id}, result


def _topic(text: str) -> dict:
    title, *rest = (part.strip() for part in text.split(" | "))
    links = [_LINK.match(part) for part in rest]
    return {
        "title": title.strip("*"),
        "description": " ".join(part for part, link in zip(rest, links) if not link),
        "document_ids": [link[1] for link in links if link],
    }
