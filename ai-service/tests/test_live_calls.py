import json

from app.live_calls import LiveCalls


def feed(live: LiveCalls, name: str, args: dict, size: int = 40) -> list[tuple[str, dict]]:
    """Streams one call in small pieces, as a model writes it."""
    text = json.dumps(args)
    pieces = [text[start : start + size] for start in range(0, len(text), size)]
    events = live.feed([{"index": 0, "id": "c1", "name": name, "args": pieces[0]}])
    for piece in pieces[1:]:
        events += live.feed([{"index": None, "id": None, "name": None, "args": piece}])
    return events


EDITS = [
    {"action": "insert_after", "block": 12, "text": "[12] " + "Teams lose work. " * 20},
    {"action": "delete", "block": 14, "text": ""},
    {"action": "replace", "block": 15, "text": "Sales teams of five or more. " * 20},
]


def test_changes_are_sent_while_the_model_writes_them():
    events = feed(LiveCalls(can_edit=True, can_draft=False), "propose_edits", {"edits": EDITS})
    assert events[0] == ("step", {"text": "Preparing the changes"})
    assert [name for name, _ in events[1:]] == ["writing"] * (len(events) - 1)

    # Put together as the panel does it.
    shown: list[dict] = []
    for _, data in events[1:]:
        shown = shown[: data["from"]] + data["edits"]
        # Never a number that is still being written, like the 1 of 12.
        assert [edit["block"] for edit in shown] == [12, 14, 15][: len(shown)]
    assert [edit["action"] for edit in shown] == ["insert_after", "delete", "replace"]
    assert shown[0]["text"] == ("Teams lose work. " * 20).strip()
    assert shown[2]["text"].startswith("Sales teams of five or more.")


def test_topics_are_sent_while_the_model_writes_them():
    topics = [
        {"title": f"Topic {number}", "description": "Learn it.", "subtopics": [{"title": "Part"}]}
        for number in range(8)
    ]
    live = LiveCalls(can_edit=False, can_draft=True)
    events = feed(live, "propose_roadmap", {"phases": [{"title": "Basics", "topics": topics}]})
    _, last = events[-1]
    phase = last["roadmap"]["phases"][0]
    assert phase["title"] == "Basics"
    part = {"title": "Part", "description": "", "links": []}
    assert phase["topics"][0] == {
        "title": "Topic 0",
        "description": "Learn it.",
        "links": [],
        "subtopics": [part],
    }


def test_nothing_is_sent_that_could_not_be_proposed():
    live = LiveCalls(can_edit=False, can_draft=False)
    assert feed(live, "propose_edits", {"edits": EDITS}) == [("step", {"text": "Preparing the changes"})]
    # Its label needs what the model has yet to write.
    assert feed(live, "search_workspace", {"query": "launch"}) == []


def test_a_call_made_again_starts_over():
    live = LiveCalls(can_edit=True, can_draft=False)
    feed(live, "propose_edits", {"edits": EDITS})
    again = feed(live, "propose_edits", {"edits": EDITS})
    assert again[0][0] == "writing" and again[0][1]["from"] == 0
