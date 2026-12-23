import json
import logging

import httpx
import pytest
from fastapi.testclient import TestClient
from langchain_core.language_models import BaseChatModel
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage, AIMessageChunk
from langchain_core.outputs import ChatGenerationChunk
from pydantic import ValidationError

from app.cache import AnswerCache
from app.config import Settings, get_settings
from app.graph.build import Models, build_graph
from app.graph.prompts import PROMPT_VERSION
from app.main import app, get_cache, get_graph, get_http
from app.resilience import CircuitBreaker, guarded
from app.schemas import ChatRequest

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
    return build_graph(Models(cards=llm, agent=llm, agent_final=llm, card_tools={}))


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


def test_text_cut_in_the_middle_of_an_emoji_is_accepted():
    half = "Ship it \ud83d"
    paper = {"format": "IEEE", "sources": [half]}
    request = ChatRequest.model_validate(
        {
            **QUESTION,
            "messages": [{"role": "user", "content": half}],
            "document": {**SUMMARISE["document"], "beforeCursor": half, "paper": paper},
        }
    )
    assert request.messages[0].content == "Ship it "
    assert request.document.before_cursor == "Ship it "
    assert request.document.paper.sources == ["Ship it "]


def test_a_settings_error_does_not_show_the_secrets(monkeypatch):
    monkeypatch.delenv("AI_MODEL", raising=False)
    with pytest.raises(ValidationError) as error:
        Settings(nvidia_api_key="a-secret-key", ai_service_token=TOKEN, _env_file=None)
    assert "ai_model" in str(error.value)
    assert "a-secret-key" not in str(error.value)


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
    app.dependency_overrides[get_graph] = lambda: build_graph(Models(broken, broken, broken, {}))
    parsed = events(client.post("/chat", json=SUMMARISE, headers=HEADERS))

    assert parsed == [("error", {"message": "The assistant is unavailable right now. Please try again."})]


def test_a_chosen_model_that_is_full_says_so_and_auto_names_who_answered(client):
    qwen = GenericFakeChatModel(messages=iter([AIMessage("In May.")]))
    full = CircuitBreaker("openai/gpt-oss-20b")
    full.reached_limit(90)
    groq = {
        "qwen": guarded(qwen, "qwen/qwen3.8-27b", CircuitBreaker("qwen/qwen3.8-27b")),
        "gpt-oss-20b": guarded(qwen, "openai/gpt-oss-20b", full),
    }
    app.dependency_overrides[get_graph] = lambda: build_graph(Models(qwen, qwen, qwen, {}, groq))

    chosen = client.post("/chat", json={**SUMMARISE, "model": "gpt-oss-20b"}, headers=HEADERS)
    [(name, data)] = events(chosen)
    assert (name, data["message"]) == ("error", "GPT-OSS 20B has reached its limit for now.")
    assert data["problem"] == {"model": "gpt-oss-20b", "reason": "limit", "retryAfter": 90}

    # The second answer comes from the cache, and still says who wrote it.
    for _ in range(2):
        parsed = events(client.post("/chat", json=SUMMARISE, headers=HEADERS))
        assert parsed[-1][1]["model"] == "qwen"
    unknown = client.post("/chat", json={**SUMMARISE, "model": "gpt-9"}, headers=HEADERS)
    assert unknown.status_code == 422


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
            {"q": "launch date", "limit": "8", "in": "all"},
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
    assert ("draft", {"text": content, "place": "new"}) in parsed
    assert ("actions", {"actions": ["create_document"], "title": "Launch plan"}) in parsed
    # Nothing is written: the user creates the document with the button.
    assert express_calls == []


def test_text_for_a_document_is_sent_apart_from_what_is_said(client):
    answer = "An introduction.\n<for_document>\nWe launch in May.\n</for_document>"
    for document, place, action in (
        (SUMMARISE["document"], "cursor", "insert"),
        (None, "new", "create_document"),
    ):
        app.dependency_overrides[get_graph] = lambda: fake_graph(answer)
        response = client.post("/chat", json={**QUESTION, "document": document}, headers=HEADERS)
        drafts = [data for name, data in events(response) if name == "draft"]
        assert texts(response).strip() == "An introduction."
        assert "".join(data["text"] for data in drafts).strip() == "We launch in May."
        assert {data["place"] for data in drafts} == {place}
        assert ("actions", {"actions": [action]}) in events(response)


def test_a_rewrite_that_was_cut_off_cannot_replace_the_selection(client):
    text = "We launch in May. Tom writes the notes."
    body = {**SUMMARISE, "card": "shorter"}
    body["document"] = {**SUMMARISE["document"], "text": text, "selection": text}
    cut = AIMessage("We launch in", response_metadata={"finish_reason": "length"})
    graph = fake_graph(cut, "We launch in May.", model=WholeReplies)
    app.dependency_overrides[get_graph] = lambda: graph

    first = events(client.post("/chat", json=body, headers=HEADERS))
    assert first[0] == ("draft", {"text": "We launch in", "place": "selection"})
    assert first[1] == ("actions", {"actions": [], "cutOff": True})

    # It is not kept for the next time either. The whole one is, and comes back the same way.
    for _ in range(2):
        parsed = events(client.post("/chat", json=body, headers=HEADERS))
        assert parsed[0] == ("draft", {"text": "We launch in May.", "place": "selection"})
        assert parsed[1] == ("actions", {"actions": ["replace"]})


class StreamedCall(GenericFakeChatModel):
    """Streams the arguments of a tool call in small pieces, as a model writes them."""

    async def _astream(self, messages, stop=None, run_manager=None, **kwargs):
        [call] = next(self.messages).tool_calls
        args = json.dumps(call["args"])
        for start in range(0, len(args), 50):
            known = {"id": call["id"], "name": call["name"]} if start == 0 else {"id": None, "name": None}
            piece = {**known, "index": 0, "args": args[start : start + 50], "type": "tool_call_chunk"}
            yield ChatGenerationChunk(message=AIMessageChunk("", tool_call_chunks=[piece]))


def test_changes_are_shown_while_they_are_written(client):
    edits = [
        {"action": "replace", "block": 1, "text": ("We launch in May. " * 20).strip()},
        {"action": "insert_after", "block": 2, "text": ("Tom writes the notes. " * 20).strip()},
    ]
    args = {"summary": "A draft.", "edits": edits}
    propose = AIMessage("", tool_calls=[{"name": "propose_edits", "args": args, "id": "c1"}])
    app.dependency_overrides[get_graph] = lambda: fake_graph(propose, model=StreamedCall)
    document = {"id": "doc-1", "title": "T", "text": "Goals\n\nPlan", "blocks": [0, 2], "canEdit": True}
    parsed = events(client.post("/chat", json={**QUESTION, "document": document}, headers=HEADERS))

    # One step only: it is not announced again once the call is complete.
    assert [name for name, _ in parsed if name != "writing"] == ["step", "text", "actions", "done"]
    assert parsed[0] == ("step", {"text": "Preparing the changes"})
    first = parsed[1][1]
    assert first["from"] == 0 and edits[0]["text"].startswith(first["edits"][0]["text"])
    assert parsed[-2] == ("actions", {"actions": [], "edits": edits})


def test_agent_drafts_a_roadmap_after_fixing_a_refused_one(client):
    def draft(**args) -> AIMessage:
        return AIMessage("", tool_calls=[{"name": "propose_roadmap", "args": args, "id": "call_1"}])

    phases = [
        {
            "title": "Basics",
            "topics": [
                {
                    "title": "Docker",
                    "description": "Run it\nlocally.",
                    "document_ids": ["made-up"],
                    "subtopics": [{"title": "Images"}],
                }
            ],
        }
    ]
    app.dependency_overrides[get_graph] = lambda: fake_graph(
        draft(phases="everything"),  # not what the tool takes
        draft(phases=phases, under_topic="Unknown"),
        draft(phases=phases, note="For a beginner."),
        model=WholeReplies,
    )
    document = {"id": "doc-1", "title": "DevOps", "type": "ROADMAP", "text": "", "canEdit": True}
    parsed = events(client.post("/chat", json={**QUESTION, "document": document}, headers=HEADERS))

    assert [data["text"] for name, data in parsed if name == "text"] == ["For a beginner."]
    images = {"title": "Images", "description": "", "links": []}
    docker = {"title": "Docker", "description": "Run it locally.", "links": [], "subtopics": [images]}
    roadmap = {"underTopic": None, "phases": [{"title": "Basics", "topics": [docker]}]}
    assert parsed[-2] == ("actions", {"actions": ["add_to_board"], "roadmap": roadmap})
    assert parsed[-1][0] == "done"


def test_a_roadmap_written_as_text_still_gets_its_outline_and_button(client):
    written = (
        "For a beginner.\n<proposed_roadmap>\n\n## Basics\n\n"
        "- Docker | Run it locally.\n  - Images\n- Git\n</proposed_roadmap>"
    )
    app.dependency_overrides[get_graph] = lambda: fake_graph(written, model=WholeReplies)
    document = {"id": "doc-1", "title": "DevOps", "type": "ROADMAP", "text": "", "canEdit": True}
    parsed = events(client.post("/chat", json={**QUESTION, "document": document}, headers=HEADERS))

    # The step makes the panel drop the text that was streamed before it.
    step = parsed.index(("step", {"text": "Drafting the roadmap"}))
    after = [data["text"] for name, data in parsed[step + 1 :] if name == "text"]
    assert after == ["For a beginner."]
    actions = parsed[-2][1]
    assert actions["actions"] == ["add_to_board"]
    docker, git = actions["roadmap"]["phases"][0]["topics"]
    assert docker["description"] == "Run it locally."
    assert [subtopic["title"] for subtopic in docker["subtopics"]] == ["Images"]
    assert git["title"] == "Git"


def test_agent_proposes_edits_and_leaves_the_rest_to_the_user(client):
    edits = [{"action": "delete", "block": 2, "text": ""}]
    propose = AIMessage(
        "",
        tool_calls=[
            {"name": "propose_edits", "args": {"summary": "One duplicate.", "edits": edits}, "id": "c1"}
        ],
    )
    # One reply only: a second model call would fail.
    app.dependency_overrides[get_graph] = lambda: fake_graph(propose, model=WholeReplies)
    document = {"id": "doc-1", "title": "PRD", "text": "Goals\n\nGoals", "blocks": [0, 2], "canEdit": True}
    parsed = events(client.post("/chat", json={**QUESTION, "document": document}, headers=HEADERS))

    assert parsed[:-1] == [
        ("step", {"text": "Preparing the changes"}),
        ("text", {"text": "One duplicate."}),
        ("actions", {"actions": [], "edits": edits}),
    ]
    assert parsed[-1][0] == "done"


def test_agent_suggests_titles_for_a_blog_post(client):
    args = {"note": "Two angles.", "titles": ["Faster docs", "Write together"]}
    propose = AIMessage("", tool_calls=[{"name": "propose_post_details", "args": args, "id": "c1"}])
    app.dependency_overrides[get_graph] = lambda: fake_graph(propose, model=WholeReplies)
    document = {
        "id": "doc-1",
        "title": "Post",
        "type": "BLOG_POST",
        "text": "",
        "canEdit": True,
        "post": {"summary": "", "tags": ["Launch"]},
    }
    parsed = events(client.post("/chat", json={**QUESTION, "document": document}, headers=HEADERS))

    details = {"titles": ["Faster docs", "Write together"], "summary": "", "tags": []}
    assert parsed[:-1] == [
        ("step", {"text": "Writing suggestions for the post"}),
        ("text", {"text": "Two angles."}),
        ("actions", {"actions": [], "details": details}),
    ]
    assert parsed[-1][0] == "done"


def test_agent_shows_the_structure_of_a_paper(client):
    args = {"summary": "One section.", "parts": [{"block": 1, "kind": "heading"}, {"block": 2, "kind": "paragraph"}]}
    propose = AIMessage("", tool_calls=[{"name": "structure_paper", "args": args, "id": "c1"}])
    app.dependency_overrides[get_graph] = lambda: fake_graph(propose, model=WholeReplies)
    document = {
        "id": "doc-1",
        "title": "Paper",
        "type": "RESEARCH_PAPER",
        "text": "1 Method\n\nWe did it.",
        "blocks": [0, 2],
        "canEdit": True,
    }
    body = {**QUESTION, "card": "structure_paper", "document": document}
    parsed = events(client.post("/chat", json=body, headers=HEADERS))

    assert parsed[:2] == [
        ("step", {"text": "Working out the structure of the text"}),
        ("text", {"text": "One section."}),
    ]
    assert parsed[2][1]["actions"] == []
    structure = parsed[2][1]["structure"]
    assert [part["kind"] for part in structure["parts"]] == ["heading", "paragraph"]
    assert structure["authors"] == [] and structure["format"] is None
    assert parsed[-1][0] == "done"


def test_the_references_card_shows_what_it_read_or_says_what_is_missing(client):
    entry = {"block": 1, "title": "Deep learning", "type": "ARTICLE", "year": "2015"}
    call = {"name": "read_references", "args": {"references": [entry]}, "id": "c1"}
    app.dependency_overrides[get_graph] = lambda: fake_graph(
        AIMessage("", tool_calls=[call]), model=WholeReplies
    )
    document = {
        "id": "doc-1",
        "title": "Paper",
        "type": "RESEARCH_PAPER",
        "text": "Text [1].\n\n# References\n\n[1] Deep learning, 2015.",
        "blocks": [0, 2, 4],
        "canEdit": True,
    }
    body = {**QUESTION, "card": "find_references", "document": document}
    parsed = events(client.post("/chat", json=body, headers=HEADERS))
    assert ("text", {"text": "I found one reference. Check them, then add them to the paper's sources."}) in parsed
    [reference] = parsed[-2][1]["references"]
    # The number of the block in the paper, not in the list the model was shown.
    assert (reference["number"], reference["blocks"]) == (1, [3])

    # Without the heading no model is asked: this one would fail.
    app.dependency_overrides[get_graph] = lambda: fake_graph()
    body["document"] = {**document, "text": "Text [1].\n\nSources\n\n[1] Deep learning, 2015."}
    parsed = events(client.post("/chat", json=body, headers=HEADERS))
    assert parsed[0][0] == "text" and parsed[0][1]["text"].startswith("I found no list to read.")
    assert [name for name, _ in parsed] == ["text", "actions", "done"]


def test_agent_suggests_searches_for_the_user_to_run(client):
    searches = [{"words": "sleep exam grades", "purpose": "Sleep helps in exams"}]
    args = {"note": "One search.", "searches": searches}
    suggest = AIMessage("", tool_calls=[{"name": "suggest_searches", "args": args, "id": "c1"}])
    app.dependency_overrides[get_graph] = lambda: fake_graph(suggest, model=WholeReplies)
    document = {"id": "doc-1", "title": "Paper", "type": "RESEARCH_PAPER", "text": "", "canEdit": True}
    parsed = events(client.post("/chat", json={**QUESTION, "document": document}, headers=HEADERS))

    assert parsed[:-1] == [
        ("step", {"text": "Choosing words to search for"}),
        ("text", {"text": "One search."}),
        ("actions", {"actions": [], "searches": searches}),
    ]


def test_agent_can_ask_the_user_first(client):
    question = {"question": "Which Goals section stays?", "options": ["First", "Second", "First", " "]}
    ask = AIMessage("", tool_calls=[{"name": "ask_user", "args": {"questions": [question]}, "id": "c1"}])
    app.dependency_overrides[get_graph] = lambda: fake_graph(ask, model=WholeReplies)
    parsed = events(client.post("/chat", json=QUESTION, headers=HEADERS))

    assert ("text", {"text": "Which Goals section stays?"}) in parsed
    asked = [{"question": "Which Goals section stays?", "options": ["First", "Second"]}]
    assert parsed[-2] == ("actions", {"actions": [], "questions": asked})


def test_an_empty_answer_is_an_error(client):
    app.dependency_overrides[get_graph] = lambda: fake_graph("<think>hm</think>")
    parsed = events(client.post("/chat", json=QUESTION, headers=HEADERS))
    assert parsed == [("error", {"message": "The assistant gave no answer. Please ask again."})]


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
