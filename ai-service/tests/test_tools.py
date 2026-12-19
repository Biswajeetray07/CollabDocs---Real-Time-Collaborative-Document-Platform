import asyncio

import httpx

from app.express_api import ExpressAPI
from app.graph.nodes import fetch_context
from app.graph.state import initial_state
from app.graph.tools import (
    ToolContext,
    changes_between,
    compare_versions,
    list_comment_threads,
    list_versions,
    read_document,
    read_section,
    search_workspace,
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


def run_tool(tool, args: dict, handler=None, token: str | None = "user-token", document=None) -> str:
    http = httpx.AsyncClient(
        transport=httpx.MockTransport(handler or (lambda r: httpx.Response(500))),
        base_url="http://express",
    )
    context = ToolContext(api=ExpressAPI(http, token), workspace_id="ws-1", document=document)
    return asyncio.run(tool.ainvoke(args, config={"configurable": {"tool_context": context}}))


def test_stored_documents_become_markdown():
    assert document_text(STORED) == "## Launch\n\nWe launch in May.\n\n- [x] Book venue"
    assert document_text(None) == ""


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
