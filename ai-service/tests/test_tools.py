import asyncio

import httpx
import pytest

from app.express_api import ExpressAPI
from app.graph.nodes import fetch_context
from app.graph.state import initial_state
from app.graph.tools import (
    ToolContext,
    changes_between,
    compare_versions,
    list_comment_threads,
    list_versions,
    propose_edits,
    propose_post_details,
    propose_roadmap,
    read_document,
    read_references,
    read_section,
    search_workspace,
    structure_paper,
    suggest_searches,
)
from app.schemas import ChatRequest
from app.prosemirror import document_text
from app.schemas import DocumentContext

DOC_ID = "6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6"
STORED = {
    "type": "doc",
    "content": [
        {"type": "heading", "attrs": {"level": 2}, "content": [{"type": "text", "text": "Launch"}]},
        {"type": "paragraph", "content": [{"type": "text", "text": "We launch in May."}]},
        {
            "type": "taskList",
            "content": [
                {
                    "type": "taskItem",
                    "attrs": {"checked": True},
                    "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Book venue"}]}],
                }
            ],
        },
    ],
}


def run_tool(tool, args: dict, handler=None, token: str | None = "user-token", document=None):
    http = httpx.AsyncClient(
        transport=httpx.MockTransport(handler or (lambda r: httpx.Response(500))),
        base_url="http://express",
    )
    context = ToolContext(api=ExpressAPI(http, token), workspace_id="ws-1", document=document)
    return asyncio.run(tool.ainvoke(args, config={"configurable": {"tool_context": context}}))


def test_stored_documents_become_markdown():
    assert document_text(STORED) == "## Launch\n\nWe launch in May.\n\n- [x] Book venue"
    assert document_text(None) == ""


def test_stored_tables_become_markdown_tables():
    def row(kind: str, *cells: str) -> dict:
        return {
            "type": "tableRow",
            "content": [
                {
                    "type": kind,
                    "content": [{"type": "paragraph", "content": [{"type": "text", "text": text}]}],
                }
                for text in cells
            ],
        }

    table = {
        "type": "table",
        "content": [row("tableHeader", "Plan", "Price"), row("tableCell", "Pro | Team", "$10")],
    }
    caption = {"type": "tableCaption", "content": [{"type": "text", "text": "Prices"}]}
    assert document_text({"type": "doc", "content": [caption, table]}) == (
        "Table: Prices\n\n| Plan | Price |\n| --- | --- |\n| Pro \\| Team | $10 |"
    )


def test_stored_citations_become_their_keys():
    def citation(cites: object) -> dict:
        return {"type": "citation", "attrs": {"cites": cites}}

    saved = '[{"id": "lecun2015deep", "page": "5-7"}, {"id": "he2016deep", "page": ""}]'
    text = {"type": "text", "text": "It works "}
    stored = {"type": "paragraph", "content": [text, citation(saved)]}
    assert document_text({"type": "doc", "content": [stored]}) == (
        "It works [@lecun2015deep, p. 5-7; @he2016deep]"
    )
    broken = {"type": "paragraph", "content": [text, citation("not JSON"), citation(None)]}
    assert document_text({"type": "doc", "content": [broken]}) == "It works "


def test_stored_formulas_become_latex():
    text = {"type": "text", "text": "Energy is "}
    inline = {"type": "math", "attrs": {"latex": "E = mc^2"}}
    equation = {"type": "equation", "attrs": {"latex": "a \\leq b"}}
    stored = {"type": "doc", "content": [{"type": "paragraph", "content": [text, inline]}, equation]}
    assert document_text(stored) == "Energy is $E = mc^2$\n\n$$\na \\leq b\n$$"


def test_stored_requirements_become_labelled_list_items():
    def requirement(text: str, **attrs) -> dict:
        return {"type": "requirement", "attrs": attrs, "content": [paragraph(text)]}

    items = [
        requirement("Log in", number=1, priority="MUST", status="DONE"),
        requirement("Export", number=4, priority="COULD", status="IN_PROGRESS"),
        requirement("New"),
    ]
    stored = {"type": "doc", "content": [{"type": "requirementList", "content": items}]}
    assert document_text(stored) == (
        "- R1 (Must, done) Log in\n- R4 (Could, in progress) Export\n- R? (Must, to do) New"
    )


def test_stored_resume_entries_keep_their_place_for_what_is_missing():
    job = {
        "type": "resumeEntry",
        "attrs": {"organisation": "Acme", "place": "", "dates": "2022 – 2024"},
        "content": [{"type": "text", "text": "Engineer"}],
    }
    stored = {"type": "doc", "content": [job, {"type": "resumeEntry"}]}
    assert document_text(stored) == "### Engineer | Acme |  | 2022 – 2024\n\n###  |  |  | "


def test_stored_roadmaps_become_text():
    def item(node_type: str, **attrs) -> dict:
        return {"type": node_type, "attrs": attrs}

    board = [
        item("section", id="s1", title="Basics", x=0, y=0, width=600, height=300),
        item("topic", id="t2", title="Images", kind="SUB", status="TODO", x=300, y=100),
        item(
            "topic",
            id="t1",
            title="Docker",
            kind="MAIN",
            status="DONE",
            description="Run it\nlocally",
            links=[
                {"label": "Docs", "url": "https://docs.docker.com"},
                {"label": "Bad", "url": "javascript:alert(1)"},
            ],
            x=20,
            y=60,
        ),
        item("topic", id="t3", title="", status="SKIPPED", x=0, y=900),
        item("note", id="n1", text="Ask Priya", x=20, y=100),
        item("connection", id="c1", source="t1", target="t2"),
        item("connection", id="c2", source="t1", target="gone"),
        {"type": "topic"},
    ]
    assert document_text({"type": "doc", "content": board}) == (
        "Roadmap: 1 of 2 topics done, 1 skipped.\n\n"
        "## Basics\n(1 of 2 topics done)\n"
        "- Docker (main topic, done)\n"
        "  About: Run it locally\n"
        "  Link: Docs https://docs.docker.com\n"
        "  Leads to: Images\n"
        "- Images (subtopic, to do)\n"
        "- Note: Ask Priya\n\n"
        "## Not in a section\n"
        "- Untitled topic (main topic, skipped)"
    )
    assert document_text({"type": "doc", "content": [item("note", id="n1", text=" ")]}) == ""


def test_roadmap_drafts_link_real_documents_and_go_under_real_topics():
    def express(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith(DOC_ID):
            return httpx.Response(200, json={"data": {"name": "Docker notes"}})
        return httpx.Response(404)

    def draft(under_topic: str, **document):
        topic = {"title": "Images", "document_ids": [DOC_ID, DOC_ID, "made-up"]}
        args = {"phases": [{"topics": [topic]}], "under_topic": under_topic}
        open_document = DocumentContext(
            **{
                "id": "d",
                "title": "T",
                "type": "ROADMAP",
                "text": "- Docker (main topic, to do)",
                "can_edit": True,
                **document,
            }
        )
        call = {"name": "propose_roadmap", "args": args, "id": "c1", "type": "tool_call"}
        return run_tool(propose_roadmap, call, express, document=open_document)

    roadmap = draft(" docker ").artifact["roadmap"]
    assert roadmap["underTopic"] == "Docker"
    assert roadmap["phases"][0]["topics"][0]["links"] == [
        {"label": "Docker notes", "url": f"/w/ws-1/d/{DOC_ID}"}
    ]

    for refused in (draft("Podman"), draft("Docker", can_edit=False), draft("Docker", type="DOCUMENT")):
        assert refused.artifact is None


def test_search_lists_documents_with_links():
    def express(request: httpx.Request) -> httpx.Response:
        assert request.headers["authorization"] == "Bearer user-token"
        documents = [{"id": DOC_ID, "name": "Q3 [draft]", "snippet": "We   launch\nin May"}]
        return httpx.Response(200, json={"data": {"documents": documents}})

    result = run_tool(search_workspace, {"query": "launch"}, express)
    assert f"- [Q3 (draft)](/w/ws-1/d/{DOC_ID}) id: {DOC_ID} | We launch in May" in result
    assert result.startswith("<search_results>")


def test_read_document_reads_it_as_the_user():
    paths = []

    def express(request: httpx.Request) -> httpx.Response:
        paths.append(request.url.path)
        if request.url.path.endswith("/content"):
            return httpx.Response(200, json={"data": {"content": STORED}})
        return httpx.Response(200, json={"data": {"name": "Q3 plan"}})

    result = run_tool(read_document, {"document_id": DOC_ID}, express)
    assert paths == [f"/api/workspaces/ws-1/documents/{DOC_ID}", f"/api/documents/{DOC_ID}/content"]
    assert f'<document title="Q3 plan" link="/w/ws-1/d/{DOC_ID}">' in result
    assert "We launch in May." in result


def test_failed_lookups_become_messages_for_the_model():
    assert "not a document id" in run_tool(read_document, {"document_id": "../../admin"})
    assert "no access" in run_tool(
        read_document, {"document_id": DOC_ID}, lambda r: httpx.Response(404)
    )
    assert "unavailable" in run_tool(search_workspace, {"query": "launch"}, token=None)


def test_read_section_reads_one_part_of_the_open_document():
    text = "# Plan\nIntro\n## Launch\nWe launch in May.\n### Venue\nHall A\n## Budget\n$10k"
    document = DocumentContext(id="d-1", title="Q3 plan", text=text)

    result = run_tool(read_section, {"heading": "launch"}, document=document)
    assert "## Launch\nWe launch in May.\n### Venue\nHall A" in result
    assert "Budget" not in result

    assert "no heading" in run_tool(read_section, {"heading": "Hiring"}, document=document)


def test_edits_are_checked_against_the_open_document():
    text = "## Goals\n\nShip in May.\n\n- One\n- Two\n\n## Goals"

    def propose(*edits: dict, **change):
        document = DocumentContext(
            **{"id": "d", "title": "T", "text": text, "blocks": [0, 2, 4, 5, 7], "can_edit": True, **change}
        )
        args = {"summary": "Tidied up.", "edits": list(edits)}
        call = {"name": "propose_edits", "args": args, "id": "c1", "type": "tool_call"}
        return run_tool(propose_edits, call, document=document)

    # Block numbers copied into the text go, and so do changes that change nothing.
    delete = {"action": "delete", "block": 5}
    result = propose(
        delete,
        {"action": "replace", "block": 2, "text": "[2] Ship in June."},
        {"action": "replace", "block": 3, "text": "- One"},
        {"action": "insert_after", "block": 0, "text": "Intro"},
    )
    assert result.artifact == {
        "note": "Tidied up.",
        "edits": [
            {**delete, "text": ""},
            {"action": "replace", "block": 2, "text": "Ship in June."},
            {"action": "insert_after", "block": 0, "text": "Intro"},
        ],
    }

    for refused in (
        propose({"action": "delete", "block": 6}),
        propose({"action": "delete", "block": 0}),
        propose({"action": "replace", "block": 2}),
        propose({"action": "replace", "block": 3, "text": "- One"}),
        propose(delete, {"action": "replace", "block": 5, "text": "## Aims"}),
        propose(delete, can_edit=False),
        propose(delete, blocks=[]),
        propose(delete, type="ROADMAP"),
    ):
        assert refused.artifact is None


@pytest.mark.parametrize("document_type", ["BLOG_POST", "RESEARCH_PAPER", "RESUME"])
def test_an_empty_post_paper_or_resume_takes_a_draft_at_its_start(document_type: str):
    post = DocumentContext(id="d", title="T", type=document_type, text="", can_edit=True)

    def draft(block: int):
        edits = [{"action": "insert_after", "block": block, "text": "## Why"}]
        args = {"summary": "A draft.", "edits": edits}
        call = {"name": "propose_edits", "args": args, "id": "c1", "type": "tool_call"}
        return run_tool(propose_edits, call, document=post).artifact

    assert draft(0)["edits"] == [{"action": "insert_after", "block": 0, "text": "## Why"}]
    assert draft(1) is None


def paper_tool(tool, args: dict, **change):
    document = {
        "id": "d",
        "title": "T",
        "type": "RESEARCH_PAPER",
        "text": "Fast [@he2016deep].",
        "blocks": [0],
        "can_edit": True,
        "paper": {"format": "APA", "sources": ["lee2020sleep: Sleep and grades (Lee, 2020)"]},
        **change,
    }
    call = {"name": tool.name, "args": args, "id": "c1", "type": "tool_call"}
    return run_tool(tool, call, document=DocumentContext(**document))


def test_a_paper_is_never_given_a_source_it_does_not_have():
    def draft(text: str, **change):
        edits = [{"action": "insert_after", "block": 1, "text": text}]
        return paper_tool(propose_edits, {"summary": "A draft.", "edits": edits}, **change)

    known = "Known [@he2016deep, p. 5; @lee2020sleep], and the rest [citation needed]."
    assert draft(known).artifact["edits"][0]["text"] == known

    refused = draft("Shown before [@lee2020sleep; @smith2019made].")
    assert refused.artifact is None
    assert "no source smith2019made" in refused.content
    # Other documents have no sources: there it is only text.
    assert draft("[@smith2019made]", type="DOCUMENT").artifact is not None


def test_searches_are_cleaned_and_only_for_editors_of_a_paper():
    def suggest(*words: str, **change):
        searches = [{"words": text, "purpose": "Sleep  helps"} for text in words]
        return paper_tool(suggest_searches, {"searches": searches}, **change).artifact

    assert suggest("sleep  exam grades", "Sleep exam grades", " ") == {
        "note": "Here is what I would search for.",
        "searches": [{"words": "Sleep exam grades", "purpose": "Sleep helps"}],
    }
    assert suggest(" ") is None
    assert suggest("one", "two", "three", "four", "five") is None
    assert suggest("sleep", can_edit=False) is None
    assert suggest("sleep", type="DOCUMENT") is None


def test_post_details_are_cleaned_and_kept_within_the_limits():
    def suggest(change: dict | None = None, **args):
        document = DocumentContext(
            **{"id": "d", "title": "T", "type": "BLOG_POST", "text": "", "can_edit": True, **(change or {})}
        )
        call = {"name": "propose_post_details", "args": args, "id": "c1", "type": "tool_call"}
        return run_tool(propose_post_details, call, document=document)

    result = suggest(
        note="Two ideas.",
        titles=["Faster  docs", "faster docs", " ", "Write together"],
        tags=["#Launch", "launch", "a", "b", "c", "d", "e"],
    )
    assert result.artifact == {
        "note": "Two ideas.",
        "details": {
            "titles": ["Faster docs", "Write together"],
            "summary": "",
            "tags": ["Launch", "a", "b", "c", "d"],
        },
    }

    for refused in (
        suggest(),
        suggest(summary="x" * 301),
        suggest(titles=["x" * 101]),
        suggest(tags=["x" * 31]),
        suggest({"can_edit": False}, titles=["A"]),
        suggest({"type": "PRD"}, titles=["A"]),
    ):
        assert refused.artifact is None


PASTED = [
    "# Abstract",
    "Attention Is All",
    "You Need",
    "Ann Lee, {ann,ben}@uni.edu, Uni Lab",
    "Abstract  We tried it. 1 Introduction It is hard.",
    "7",
    "It works. " + "x" * 400,
]


def structure(parts: list[dict], change: dict | None = None, max_chars: int = 10_000, **args):
    text = "\n\n".join(PASTED)
    blocks = [2 * index for index in range(len(PASTED))]
    document = DocumentContext(
        **{
            "id": "d",
            "title": "Untitled",
            "type": "RESEARCH_PAPER",
            "text": text,
            "blocks": blocks,
            "can_edit": True,
            **(change or {}),
        }
    )
    context = ToolContext(
        api=ExpressAPI(httpx.AsyncClient(), None),
        workspace_id="ws-1",
        document=document,
        max_document_chars=max_chars,
    )
    args = {"summary": "Found it.", "parts": parts, **args}
    call = {"name": "structure_paper", "args": args, "id": "c1", "type": "tool_call"}
    return asyncio.run(
        structure_paper.ainvoke(call, config={"configurable": {"tool_context": context}})
    )


PARTS = [
    {"block": 2, "kind": "details"},
    {"block": 5, "starts": "Abstract We", "kind": "paragraph", "new_heading": " Abstract "},
    {"block": 5, "starts": "1 Introduction", "kind": "heading", "level": 9},
    {"block": 5, "starts": "It is hard.", "kind": "paragraph"},
]


def test_a_papers_structure_names_only_what_is_in_its_text():
    people = [
        {"name": "Ann Lee", "affiliation": "Uni Lab", "email": "ann@uni.edu"},
        {"name": "Ann Lee", "affiliation": "Made-up Lab", "email": "eve@uni.edu"},
    ]
    result = structure(
        PARTS, remove=[1, 6], title="Attention Is All You Need", authors=people, keywords=[], format="IEEE"
    )
    found = result.artifact["structure"]
    assert result.artifact["note"] == "Found it."
    assert found["remove"] == [1, 6]
    assert found["title"] == "Attention Is All You Need"
    assert found["format"] == "IEEE"
    assert found["authors"] == [people[0], {"name": "Ann Lee", "affiliation": "", "email": ""}]
    assert found["parts"] == [
        {"block": 2, "starts": "", "kind": "details", "level": 1, "newHeading": ""},
        # It begins with the block, so no words are needed to find it.
        {"block": 5, "starts": "", "kind": "paragraph", "level": 1, "newHeading": "Abstract"},
        {"block": 5, "starts": "1 Introduction", "kind": "heading", "level": 3, "newHeading": ""},
        {"block": 5, "starts": "It is hard.", "kind": "paragraph", "level": 1, "newHeading": ""},
    ]


def test_a_structure_that_does_not_fit_the_text_is_refused():
    first = {"block": 1, "kind": "paragraph"}
    for refused in (
        structure([]),
        structure([{"block": 8, "kind": "paragraph"}]),
        structure([{"block": 5, "kind": "keep"}, first]),
        structure([first, first]),
        structure([{"block": 5, "starts": "We never wrote this", "kind": "paragraph"}]),
        # The heading would take the text under it along.
        structure([{"block": 7, "kind": "heading"}]),
        structure([first], remove=[7]),
        structure([{"block": 2, "kind": "details"}]),
        structure(PARTS, title="Another Paper"),
        structure(PARTS, authors=[{"name": "Eve"}]),
        structure(PARTS, keywords=["robots"]),
        structure(PARTS, {"can_edit": False}),
        structure(PARTS, {"type": "DOCUMENT"}),
        structure(PARTS, {"blocks": []}),
        structure(PARTS, max_chars=100),
    ):
        assert refused.artifact is None


def references(entries: list[dict], blocks: list[str], change: dict | None = None):
    """Reads a list that stands under its heading, after one block of text."""
    texts = ["Text [1].", "# References", *blocks]
    document = DocumentContext(
        **{
            "id": "d",
            "title": "T",
            "type": "RESEARCH_PAPER",
            "text": "\n\n".join(texts),
            "blocks": [2 * index for index in range(len(texts))],
            "can_edit": True,
            **(change or {}),
        }
    )
    entries = [{"type": "ARTICLE", **entry} for entry in entries]
    call = {"name": "read_references", "args": {"references": entries}, "id": "c1", "type": "tool_call"}
    context = ToolContext(
        api=ExpressAPI(httpx.AsyncClient(), None), workspace_id="ws-1", document=document
    )
    return asyncio.run(
        read_references.ainvoke(call, config={"configurable": {"tool_context": context}})
    )


DEEP_LEARNING = (
    "[1] Y. LeCun, Y. Bengio, G. Hinton. Deep learn-\ning. Nature, vol. 521, no. 7553, "
    "pp. 436–444, 2015. https://doi.org/10.1038/nature14539."
)


def test_references_say_only_what_their_entry_says():
    entry = {
        "block": 1,
        "title": "Deep learning",
        "authors": ["LeCun, Y.", "Bengio, Yoshua", "Someone, E.", "et al."],
        "container": "Nature",
        "year": "2015a",
        "volume": "vol. 521",
        "issue": "755",
        "pages": "436-444",
        "publisher": "Springer",
        "url": "https://doi.org/10.1038/nature14539.",
    }
    [found] = references([entry], [DEEP_LEARNING]).artifact["references"]
    assert (found["number"], found["blocks"], found["isLong"]) == (1, [3], False)
    assert found["source"] == {
        "type": "ARTICLE",
        "title": "Deep learning",
        # The entry has "Y.", not "Yoshua", and nobody called Someone.
        "authors": ["LeCun, Y.", "Bengio"],
        "year": "2015",
        "container": "Nature",
        "volume": "521",
        "issue": "",
        "pages": "436-444",
        "publisher": "",
        "edition": "",
        "doi": "10.1038/nature14539",
        "url": "",
        "accessed": "",
    }


def test_references_may_share_a_block_or_take_several():
    first = {"block": 1, "title": "Adam", "year": "2014"}
    second = {"block": 1, "title": "Dropout", "authors": ["Hinton, G."], "year": "2014"}
    [adam, dropout] = references(
        [first, second], ["[1] D. Kingma. Adam. 2014. [2] G. Hinton. Dropout. 2014."]
    ).artifact["references"]
    assert (adam["original"], dropout["original"]) == (
        "[1] D. Kingma. Adam. 2014.",
        "[2] G. Hinton. Dropout. 2014.",
    )
    assert dropout["source"]["authors"] == ["Hinton, G."]
    assert (adam["blocks"], dropout["blocks"]) == ([3], [3])

    # The lines a PDF broke. What no field reaches is not taken along.
    third = {"block": 4, "title": "Maps", "year": "2020"}
    lines = ["1. D. Kingma.", "Adam.", "ICLR, 2014.", "Rao. Maps, 2020.", "Written by hand."]
    [adam, maps] = references([first, third], lines).artifact["references"]
    assert (adam["number"], adam["blocks"]) == (1, [3, 4, 5])
    assert (maps["number"], maps["blocks"]) == (None, [6])


def test_references_that_do_not_fit_the_list_are_refused():
    entry = {"block": 1, "title": "Deep learning"}
    two = DEEP_LEARNING + " [2] A. Rao. Maps. 2020."
    for refused in (
        references([], [DEEP_LEARNING]),
        references([{**entry, "block": 2}], [DEEP_LEARNING]),
        references([{**entry, "title": "Deeper learning"}], [DEEP_LEARNING]),
        references([{**entry, "block": 2}, entry], [DEEP_LEARNING, DEEP_LEARNING]),
        # The second entry would be lost with the block.
        references([entry], [two]),
        references([entry], [DEEP_LEARNING], {"can_edit": False}),
        references([entry], [DEEP_LEARNING], {"type": "DOCUMENT"}),
        references([entry], [DEEP_LEARNING], {"blocks": []}),
    ):
        assert refused.artifact is None


def test_sections_are_read_with_their_block_numbers():
    document = DocumentContext(
        id="d", title="T", text="# Plan\n\n## Launch\n\nMay.", blocks=[0, 2, 4], can_edit=True
    )
    result = run_tool(read_section, {"heading": "launch"}, document=document)
    assert "[2] ## Launch\n\n[3] May." in result


def paragraph(text: str) -> dict:
    return {"type": "paragraph", "content": [{"type": "text", "text": text}]}


THREADS = {
    "threads": [
        {
            "quote": "launch on 14 May",
            "content": "Can we move this to June?",
            "author": {"name": "Priya", "email": "priya@example.com"},
            "createdAt": "2026-06-03T09:15:00.000Z",
            "replies": [{"content": "June 2 works.", "author": {"name": None, "email": "tom@example.com"}}],
        }
    ],
    "hasMore": False,
}
VERSIONS = [
    {"versionNumber": 4, "kind": "MANUAL", "name": "Final draft", "createdBy": {"name": "Priya"}, "createdAt": "2026-06-03T10:00:00.000Z"},
    {"versionNumber": 3, "kind": "AUTO", "name": None, "createdBy": None, "createdAt": "2026-06-02T08:00:00.000Z"},
]
OPEN_DOCUMENT = DocumentContext(id=DOC_ID, title="Q3 plan", text="# Plan\n\nWe launch in June.")


def workspace(request: httpx.Request) -> httpx.Response:
    """A fake Express API with one document, its comments and its versions."""
    path = request.url.path
    if path == f"/api/workspaces/ws-1/documents/{DOC_ID}":
        data = {"name": "Q3 plan"}
    elif path == "/api/comments/threads":
        assert dict(request.url.params) == {"targetType": "DOCUMENT", "targetId": DOC_ID}
        data = THREADS
    elif path == f"/api/documents/{DOC_ID}/versions":
        data = VERSIONS[: int(request.url.params["limit"])]
    elif path.startswith(f"/api/documents/{DOC_ID}/versions/"):
        number = int(path.rsplit("/", 1)[1])
        text = "We launch in May." if number == 4 else "We launch soon."
        data = {"content": {"type": "doc", "content": [paragraph("# Plan"), paragraph(text)]}}
    else:
        return httpx.Response(404)
    return httpx.Response(200, json={"data": data})


def test_comment_threads_read_as_names_not_emails():
    result = run_tool(list_comment_threads, {}, workspace, document=OPEN_DOCUMENT)

    assert 'Thread 1 on "launch on 14 May", started 3 Jun 2026, 09:15 UTC:' in result
    assert "Priya: Can we move this to June?" in result
    assert "Someone: June 2 works." in result
    assert "@example.com" not in result
    assert result.startswith("<comment_threads>")


def test_versions_are_listed_newest_first():
    result = run_tool(list_versions, {}, workspace, document=OPEN_DOCUMENT)

    assert 'Version 4 "Final draft": saved by Priya, 3 Jun 2026, 10:00 UTC' in result
    assert "Version 3: kept automatically before the last editing session" in result


def test_compare_versions_shows_removed_and_added_lines():
    since = run_tool(compare_versions, {"from_version": 4}, workspace, document=OPEN_DOCUMENT)
    assert 'from="version 4" to="the current text"' in since
    assert "-We launch in May.\n+We launch in June." in since

    between = run_tool(compare_versions, {"from_version": 3, "to_version": 4}, workspace, document=OPEN_DOCUMENT)
    assert 'to="version 4"' in between
    assert "We launch soon." in between


def test_contact_details_in_stored_resumes_are_hidden():
    contact = "anna@example.com | +1 555 010 1234 | https://example.com/anna"

    def express(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/search"):
            data = {"documents": [{"id": DOC_ID, "name": "CV", "type": "RESUME", "snippet": contact}]}
        elif path.endswith("/threads"):
            data = {"threads": [{"quote": contact, "content": "Is this right?"}]}
        elif path.endswith("/content") or "/versions/" in path:
            data = {"content": {"type": "doc", "content": [paragraph(contact), paragraph("2019 - 2024")]}}
        else:
            data = {"name": "CV", "type": "RESUME"}
        return httpx.Response(200, json={"data": data})

    for tool, args in (
        (search_workspace, {"query": "anna"}),
        (read_document, {"document_id": DOC_ID}),
        (list_comment_threads, {"document_id": DOC_ID}),
    ):
        assert "[email] | [phone] | [link]" in run_tool(tool, args, express)

    # The open resume comes with its details hidden: that is no change.
    text = "[email 1] | [phone 1] | [link 1]\n\n2019 - 2024"
    resume = DocumentContext(id=DOC_ID, title="CV", type="RESUME", text=text)
    assert "No changes." in run_tool(compare_versions, {"from_version": 1}, express, document=resume)


def test_changes_skip_blank_lines_and_headers():
    diff = changes_between("# Plan\n\nOld line\n\nSame", "# Plan\n\nNew line\n\nSame")
    assert diff.splitlines() == ["…", "-Old line", "+New line"]
    assert changes_between("Same", "Same") == ""


def card_state(card: str) -> dict:
    request = ChatRequest.model_validate(
        {
            "workspaceId": "ws-1",
            "card": card,
            "messages": [{"role": "user", "content": card}],
            "document": OPEN_DOCUMENT.model_dump(by_alias=True),
        }
    )
    return initial_state(request, max_document_chars=1_000)


def run_fetch(card: str, handler=workspace) -> str:
    http = httpx.AsyncClient(transport=httpx.MockTransport(handler), base_url="http://express")
    context = ToolContext(api=ExpressAPI(http, "user-token"), workspace_id="ws-1", document=OPEN_DOCUMENT)
    update = asyncio.run(fetch_context(card_state(card), {"configurable": {"tool_context": context}}))
    return update["card_context"]


def test_cards_load_comments_and_changes_first():
    assert "Priya: Can we move this to June?" in run_fetch("discussions")

    changes = run_fetch("changes")
    assert changes.startswith('Compared with Version 4 "Final draft": saved by Priya')
    assert "-We launch in May." in changes
    assert "+We launch in June." in changes


def test_cards_say_when_workspace_data_cannot_be_loaded():
    assert "could not be loaded" in run_fetch("discussions", lambda r: httpx.Response(500))

    def no_versions(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"data": []})

    assert "no saved versions yet" in run_fetch("changes", no_versions)
