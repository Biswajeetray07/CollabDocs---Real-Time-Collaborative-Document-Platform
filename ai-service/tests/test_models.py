"""Choosing the model: Auto moves on to the next one, a chosen model is never replaced."""

import asyncio

import pytest
from langchain_core.messages import AIMessage
from langchain_core.runnables import RunnableLambda

from app.config import Settings
from app.graph.nodes import groq_messages, make_skill_node, route_request
from app.llm import build_groq
from app.models import GROQ_MAX_CHARS, GROQ_MODELS, auto_order, choice_of
from app.resilience import ModelUnavailable
from tests.test_graph import make_state


def answering(name: str) -> RunnableLambda:
    async def answer(messages):
        return AIMessage(name)

    return RunnableLambda(answer)


def at_its_limit() -> RunnableLambda:
    async def refuse(messages):
        raise ModelUnavailable("full", "limit", 90)

    return RunnableLambda(refuse)


def who_answers(state, **changed) -> str:
    groq = {choice: answering(choice) for choice in GROQ_MODELS} | changed
    reply = asyncio.run(make_skill_node(answering("nvidia"), groq)(state, {}))
    return reply["messages"][0].content


def test_auto_picks_by_task_and_moves_on_when_a_model_is_full():
    selected = {"id": "d", "title": "T", "text": "hey guys", "selection": "hey guys"}
    assert who_answers(make_state(card="fix_grammar", document=selected)) == "gpt-oss-20b"
    assert who_answers(make_state(card="resume_review")) == "gpt-oss-120b"
    assert who_answers(make_state()) == "qwen"

    assert who_answers(make_state(), qwen=at_its_limit()) == auto_order("summarise")[1]
    assert who_answers(make_state(), **dict.fromkeys(GROQ_MODELS, at_its_limit())) == "nvidia"


def test_a_chosen_model_is_never_replaced():
    assert who_answers(make_state(model="gpt-oss-120b")) == "gpt-oss-120b"
    assert who_answers(make_state(model="nvidia")) == "nvidia"

    with pytest.raises(ModelUnavailable) as full:
        who_answers(make_state(model="qwen"), qwen=at_its_limit())
    assert (full.value.reason, full.value.retry_after) == ("limit", 90)


def test_long_texts_go_to_nvidia_or_are_refused_by_a_chosen_model():
    long = {"id": "d", "title": "T", "text": "a" * GROQ_MAX_CHARS}
    state = {**make_state(document=long), "max_document_chars": 120_000}
    assert who_answers(state) == "nvidia"
    with pytest.raises(ModelUnavailable) as refused:
        who_answers({**state, "model": "qwen"})
    assert refused.value.reason == "too_long"


def test_a_rewrite_only_takes_the_text_around_the_selection():
    text = "a" * 5_000 + " hey guys " + "b" * 5_000
    document = {"id": "d", "title": "T", "text": text, "selection": "hey guys"}
    state = {**make_state(card="shorter", document=document), "max_document_chars": 120_000}
    system = groq_messages(state)[0].content
    assert "hey guys" in system
    assert "a" * 900 in system and "a" * 1_100 not in system


def test_typed_questions_to_a_groq_model_are_answered_without_tools():
    question = make_state(card=None, model="qwen")
    assert route_request(question) == "skill"
    assert route_request(make_state(card=None, model="nvidia")) == "agent"
    assert "choose Auto or NVIDIA" in groq_messages(question)[0].content
    assert who_answers(question) == "qwen"

    # The import is made with a tool.
    importing = make_state(card="import_resume", model="qwen")
    assert route_request(importing) == "skill"
    with pytest.raises(ModelUnavailable) as refused:
        who_answers(importing)
    assert refused.value.reason == "unsupported"


def test_the_groq_models_are_built_only_with_a_key():
    settings = {"nvidia_api_key": "test", "ai_model": "fake", "ai_service_token": "t" * 32}
    without = Settings(**settings, groq_api_key="", _env_file=None)
    assert build_groq(without) == {}
    with_key = Settings(**settings, groq_api_key="test", _env_file=None)
    assert list(build_groq(with_key)) == list(GROQ_MODELS)


def test_the_panel_is_told_the_menus_name_of_the_model():
    assert choice_of("openai/gpt-oss-120b") == "gpt-oss-120b"
    assert choice_of("nvidia/any-model") == "nvidia"
