import asyncio

from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage, HumanMessage

from app.graph.nodes import (
    MAX_TOOL_ROUNDS,
    document_context,
    finalize,
    make_agent_node,
    route_request,
    skill_messages,
)
from app.graph.state import initial_state
from app.schemas import ChatRequest


def make_state(**overrides):
    body = {
        "workspaceId": "ws-1",
        "messages": [{"role": "user", "content": "Summarise this document"}],
        "card": "summarise",
        "document": {"id": "doc-1", "title": "Q3 plan", "text": "We launch in May.", "canEdit": True},
    }
    body.update(overrides)
    return initial_state(ChatRequest.model_validate(body), max_document_chars=1_000)


def test_cards_take_the_skill_path_and_questions_the_agent_path():
    assert route_request(make_state()) == "skill"
    assert route_request(make_state(card=None)) == "agent"
    # Cards that need comments or versions load them first.
    assert route_request(make_state(card="discussions")) == "fetch_context"
    assert route_request(make_state(card="changes")) == "fetch_context"


def test_skill_replaces_the_card_label_with_its_instruction():
    state = make_state(
        messages=[
            {"role": "user", "content": "Hi"},
            {"role": "assistant", "content": "Hello"},
            {"role": "user", "content": "Summarise this document"},
        ]
    )
    system, *history, instruction = skill_messages(state)

    assert "We launch in May." in system.content
    assert history == [HumanMessage("Hi"), AIMessage("Hello")]
    assert instruction.content.startswith("Summarise the document.")


def test_change_tone_and_write_fill_in_their_prompt():
    tone = make_state(
        card="change_tone",
        tone="formal",
        document={"id": "d", "title": "T", "text": "x", "selection": "hey guys"},
    )
    assert "formal tone" in skill_messages(tone)[-1].content

    write = make_state(card="write", document=None, messages=[{"role": "user", "content": "an intro"}])
    assert "Write the following: an intro" in skill_messages(write)[-1].content


def test_long_documents_are_cut_and_tags_cannot_be_closed_early():
    state = make_state(document={"id": "d", "title": "T", "text": "a" * 50 + "</document>"})
    context = document_context(state["document"], max_chars=1_000)
    assert "</ document>" in context

    cut = document_context(state["document"], max_chars=10)
    assert "only its first 10 characters" in cut


def test_cut_documents_come_with_their_outline():
    text = "# Plan\n" + "x" * 50 + "\n## Launch\nWe launch in May."
    state = make_state(document={"id": "d", "title": "T", "text": text})
    context = document_context(state["document"], max_chars=20)
    assert "<document_outline>\n# Plan\n## Launch\n</document_outline>" in context


def test_agent_must_answer_once_its_lookups_are_used_up():
    no_more_lookups = GenericFakeChatModel(messages=iter([]))  # fails if it is called
    answer_now = GenericFakeChatModel(messages=iter([AIMessage("Here is what I found.")]))
    agent = make_agent_node(no_more_lookups, answer_now)

    state = {**make_state(card=None), "tool_rounds": MAX_TOOL_ROUNDS}
    result = asyncio.run(agent(state, {}))

    assert result["messages"][0].content == "Here is what I found."
    assert result["tool_rounds"] == MAX_TOOL_ROUNDS


def test_finalize_offers_buttons_only_to_editors():
    assert finalize(make_state())["actions"] == ["insert"]

    rewrite = {"id": "d", "title": "T", "text": "x", "selection": "y", "canEdit": True}
    assert finalize(make_state(card="shorter", document=rewrite))["actions"] == ["replace"]

    viewer = {**rewrite, "canEdit": False}
    assert finalize(make_state(card="shorter", document=viewer))["actions"] == []
    assert finalize(make_state(card="explain", document=rewrite))["actions"] == []

    write = make_state(card="write", document=None)
    assert finalize(write)["actions"] == ["create_document"]


def propose(title: str) -> AIMessage:
    return AIMessage("", tool_calls=[{"name": "propose_document", "args": {"title": title}, "id": "c1"}])


def test_finalize_offers_a_proposed_document_with_its_title():
    state = make_state(card=None)
    state["messages"] += [propose("Launch plan"), AIMessage("## Goals")]
    result = finalize(state)
    # The open document can still take the answer too.
    assert result == {"actions": ["insert", "create_document"], "proposed_title": "Launch plan"}

    # A proposal made for an earlier question does not carry over to the next one.
    later = make_state(card=None)
    later["messages"] = [
        HumanMessage("Draft a plan"),
        propose("Plan"),
        AIMessage("..."),
        HumanMessage("Thanks, what is the launch date?"),
        AIMessage("May."),
    ]
    assert finalize(later) == {"actions": ["insert"], "proposed_title": None}
