import json
import logging

import httpx
import pytest
from fastapi.testclient import TestClient
from langchain_core.language_models import BaseChatModel
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage

from app.cache import AnswerCache
from app.config import Settings, get_settings
from app.graph.build import Models, build_graph
from app.graph.prompts import PROMPT_VERSION
from app.main import app, get_cache, get_graph, get_http

TOKEN = "t" * 32
HEADERS = {"X-Internal-Token": TOKEN}
DOC_ID = "6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6"
SUMMARISE = {
    "workspaceId": "ws-1",
    "card": "summarise",
    "messages": [{"role": "user", "content": "Summarise this document"}],
    "document": {"id": "doc-1", "title": "Q3 plan", "text": "We launch in May.", "canEdit": True},
}
QUESTION = {
    "workspaceId": "ws-1",
    "messages": [{"role": "user", "content": "When is the launch?"}],
}


class WholeReplies(GenericFakeChatModel):
    """Plays back whole replies (tool calls included) instead of streaming them word by word."""

    _stream = BaseChatModel._stream
    _astream = BaseChatModel._astream


def fake_graph(*replies, model=GenericFakeChatModel):
    llm = model(messages=iter([AIMessage(r) if isinstance(r, str) else r for r in replies]))
    return build_graph(Models(cards=llm, agent=llm, agent_final=llm))


# Requests the fake Express backend received, as (path, query, authorization header).
express_calls: list[tuple[str, dict, str | None]] = []


def fake_express(request: httpx.Request) -> httpx.Response:
    express_calls.append(
        (request.url.path, dict(request.url.params), request.headers.get("authorization"))
    )
    documents = [{"id": DOC_ID, "name": "Q3 plan", "snippet": "We launch in May."}]
    return httpx.Response(200, json={"success": True, "data": {"documents": documents}})


@pytest.fixture
def client():
    express_calls.clear()
    app.dependency_overrides[get_settings] = lambda: Settings(
        nvidia_api_key="test", ai_model="fake", ai_service_token=TOKEN, _env_file=None
    )
    app.dependency_overrides[get_http] = lambda: httpx.AsyncClient(
        transport=httpx.MockTransport(fake_express), base_url="http://express"
    )
    cache = AnswerCache()
    app.dependency_overrides[get_cache] = lambda: cache
    yield TestClient(app)
    app.dependency_overrides.clear()


def events(response) -> list[tuple[str, dict]]:
    parsed = []
    for block in response.text.strip().split("\n\n"):
        name, data = block.split("\n")
        parsed.append((name.removeprefix("event: "), json.loads(data.removeprefix("data: "))))
    return parsed


def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_chat_needs_the_internal_token(client):
    app.dependency_overrides[get_graph] = lambda: fake_graph("unused")
    assert client.post("/chat", json=SUMMARISE).status_code == 401
    assert client.post("/chat", json=SUMMARISE, headers={"X-Internal-Token": "wrong"}).status_code == 401


def test_invalid_requests_are_rejected(client):
    app.dependency_overrides[get_graph] = lambda: fake_graph("unused")
    no_document = {**SUMMARISE, "document": None}
    unknown_card = {**SUMMARISE, "card": "delete_everything"}
    no_selection = {**SUMMARISE, "card": "shorter"}

    for body in (no_document, unknown_card, no_selection):
        assert client.post("/chat", json=body, headers=HEADERS).status_code == 422


def test_chat_streams_the_answer_without_reasoning(client):
    app.dependency_overrides[get_graph] = lambda: fake_graph(
        "<think>read it first</think> It launches in May."
    )
    response = client.post("/chat", json=SUMMARISE, headers=HEADERS)

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")

    parsed = events(response)
    text = "".join(data["text"] for name, data in parsed if name == "text")
    assert text == "It launches in May."
    assert parsed[-2] == ("actions", {"actions": ["insert"]})
    assert parsed[-1][0] == "done"
    assert len(parsed[-1][1]["runId"]) == 32


def test_model_failure_becomes_an_error_event(client):
    class Broken(GenericFakeChatModel):
        async def _astream(self, *args, **kwargs):
            raise RuntimeError("model down")
            yield  # makes this an async generator

        def _generate(self, *args, **kwargs):
            raise RuntimeError("model down")

    broken = Broken(messages=iter([]))
    app.dependency_overrides[get_graph] = lambda: build_graph(Models(broken, broken, broken))
    parsed = events(client.post("/chat", json=SUMMARISE, headers=HEADERS))

    assert parsed == [("error", {"message": "The assistant is unavailable right now. Please try again."})]


def test_agent_looks_things_up_as_the_user_and_cites_its_source(client):
    search = AIMessage(
        "",
        tool_calls=[{"name": "search_workspace", "args": {"query": "launch date"}, "id": "call_1"}],
    )
    answer = f"It launches in May, per [Q3 plan](/w/ws-1/d/{DOC_ID})."
    app.dependency_overrides[get_graph] = lambda: fake_graph(search, answer, model=WholeReplies)

    response = client.post(
        "/chat", json=QUESTION, headers={**HEADERS, "X-User-Token": "user-access-token"}
    )
    parsed = events(response)

    assert parsed[0] == ("step", {"text": "Searching the workspace for “launch date”"})
    text = "".join(data["text"] for name, data in parsed if name == "text")
    assert text == answer
    assert parsed[-1][0] == "done"
    assert express_calls == [
        (
            "/api/workspaces/ws-1/search",
            {"q": "launch date", "limit": "8"},
            "Bearer user-access-token",
        )
    ]


def texts(response) -> str:
    return "".join(data["text"] for name, data in events(response) if name == "text")


def test_agent_proposes_a_new_document_without_creating_it(client):
    propose = AIMessage(
        "",
        tool_calls=[{"name": "propose_document", "args": {"title": "  Launch\nplan "}, "id": "call_1"}],
    )
    content = "## Goals\nLaunch in May."
    app.dependency_overrides[get_graph] = lambda: fake_graph(propose, content, model=WholeReplies)

    body = {**QUESTION, "messages": [{"role": "user", "content": "Create a launch plan document"}]}
    parsed = events(client.post("/chat", json=body, headers=HEADERS))

    assert parsed[0] == ("step", {"text": "Preparing a new document “Launch plan”"})
    assert "".join(data["text"] for name, data in parsed if name == "text") == content
    assert ("actions", {"actions": ["create_document"], "title": "Launch plan"}) in parsed
    # Nothing is written: the user creates the document with the button.
    assert express_calls == []


def test_card_answers_are_cached_unless_asked_again(client):
    graph = fake_graph("First answer.", "Second answer.")
    app.dependency_overrides[get_graph] = lambda: graph

    first = texts(client.post("/chat", json=SUMMARISE, headers=HEADERS))
    repeat = texts(client.post("/chat", json=SUMMARISE, headers=HEADERS))
    again = texts(client.post("/chat", json={**SUMMARISE, "fresh": True}, headers=HEADERS))

    assert first == repeat == "First answer."
    assert again == "Second answer."


def test_each_run_is_logged_without_its_content(client, caplog):
    caplog.set_level(logging.INFO, logger="ai_service")
    app.dependency_overrides[get_graph] = lambda: fake_graph("It launches in May.")
    client.post("/chat", json=SUMMARISE, headers=HEADERS)

    lines = [r.getMessage() for r in caplog.records if r.getMessage().startswith("assistant_run")]
    assert len(lines) == 1
    record = json.loads(lines[0].removeprefix("assistant_run "))
    assert record["path"] == "card:summarise"
    assert record["outcome"] == "done"
    assert record["prompt_version"] == PROMPT_VERSION
    assert record["ttft_ms"] is not None
    assert "launch" not in lines[0].lower()
