import asyncio

import httpx
import pytest
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage
from langchain_core.outputs import ChatGenerationChunk

from app.cache import AnswerCache
from app.resilience import AnswerInterrupted, CircuitBreaker, ModelUnavailable, guarded, resilient
from app.run_log import RunRecord
from app.schemas import ChatRequest


class FailsAtOnce(GenericFakeChatModel):
    async def _astream(self, *args, **kwargs):
        raise RuntimeError("model down")
        yield  # makes this an async generator


class FailsMidway(GenericFakeChatModel):
    async def _astream(self, *args, **kwargs):
        yield ChatGenerationChunk(message=AIMessageChunk(content="Half an"))
        raise RuntimeError("connection lost")


class GoesSilent(GenericFakeChatModel):
    """Stops while it is still reasoning; the client gives up waiting."""

    async def _astream(self, *args, **kwargs):
        reasoning = AIMessageChunk(content="", additional_kwargs={"reasoning_content": "Hm"})
        yield ChatGenerationChunk(message=reasoning)
        raise TimeoutError("nothing came")


class Refused(Exception):
    """As Groq's client reports an HTTP error."""

    def __init__(self, status: int, headers: dict[str, str]) -> None:
        super().__init__(f"HTTP {status}")
        self.status_code = status
        self.response = httpx.Response(status, headers=headers)


def refusing(status: int, headers: dict[str, str] | None = None) -> GenericFakeChatModel:
    class Refuses(GenericFakeChatModel):
        async def _astream(self, *args, **kwargs):
            raise Refused(status, headers or {})
            yield  # makes this an async generator

    return Refuses(messages=iter([]))


def backup_model(text: str = "Backup answer.") -> GenericFakeChatModel:
    return GenericFakeChatModel(messages=iter([AIMessage(text)]))


def ask(model, run: RunRecord | None = None):
    config = {"configurable": {"run": run}} if run else None
    return asyncio.run(model.ainvoke([HumanMessage("hi")], config))


def test_fallback_answers_when_the_main_model_fails_before_writing():
    model = resilient(
        FailsAtOnce(messages=iter([])), "main", CircuitBreaker("main"),
        backup_model(), "backup", CircuitBreaker("backup"),
    )
    run = RunRecord(path="card:summarise")

    assert ask(model, run).content == "Backup answer."
    assert run.model == "backup"
    assert run.fallback_used is True


def test_no_fallback_once_the_user_has_seen_part_of_the_answer():
    backup = backup_model("Never used.")
    model = resilient(
        FailsMidway(messages=iter([])), "main", CircuitBreaker("main"),
        backup, "backup", CircuitBreaker("backup"),
    )

    with pytest.raises(AnswerInterrupted):
        ask(model)
    assert next(backup.messages).content == "Never used."


def test_breaker_skips_a_failing_model_for_a_while():
    now = [0.0]
    breaker = CircuitBreaker("main", threshold=3, cooldown=30, clock=lambda: now[0])
    model = resilient(
        FailsAtOnce(messages=iter([])), "main", breaker,
        GenericFakeChatModel(messages=iter([AIMessage("Backup.")] * 5)), "backup", CircuitBreaker("backup"),
    )

    for _ in range(3):
        ask(model)
    assert not breaker.allows()

    now[0] = 31.0
    assert breaker.allows()


def test_a_silent_model_is_skipped_at_once_when_there_is_a_fallback():
    breaker = CircuitBreaker("main")
    model = resilient(
        GoesSilent(messages=iter([])), "main", breaker,
        backup_model(), "backup", CircuitBreaker("backup"),
    )
    assert ask(model).content == "Backup answer."
    assert not breaker.allows()

    alone = CircuitBreaker("main")
    with pytest.raises(ModelUnavailable):
        ask(resilient(GoesSilent(messages=iter([])), "main", alone))
    assert alone.allows()


def test_a_model_at_its_limit_is_skipped_for_as_long_as_it_says():
    now = [0.0]
    breaker = CircuitBreaker("qwen", clock=lambda: now[0])
    model = guarded(refusing(429, {"retry-after": "120"}), "qwen", breaker)

    with pytest.raises(ModelUnavailable) as first:
        ask(model)
    assert (first.value.reason, first.value.retry_after) == ("limit", 120)

    # Without calling it again, and with the time that is left.
    now[0] = 20.0
    with pytest.raises(ModelUnavailable) as second:
        ask(model)
    assert (second.value.reason, second.value.retry_after) == ("limit", 100)

    now[0] = 121.0
    assert breaker.allows()


def test_a_request_that_is_too_long_does_not_pause_the_model():
    breaker = CircuitBreaker("qwen", threshold=1)
    with pytest.raises(ModelUnavailable) as refused:
        ask(guarded(refusing(413), "qwen", breaker))
    assert refused.value.reason == "too_long"
    assert breaker.allows()


def test_cache_expires_and_keys_on_what_the_answer_depends_on():
    now = [0.0]
    cache = AnswerCache(ttl_seconds=600, clock=lambda: now[0])
    body = {
        "workspaceId": "ws-1",
        "card": "summarise",
        "messages": [{"role": "user", "content": "Summarise"}],
        "document": {"id": "d", "title": "T", "text": "We launch in May."},
    }
    key = AnswerCache.key(ChatRequest.model_validate(body))
    other_text = {**body, "document": {**body["document"], "text": "We launch in June."}}
    asked_again = {**body, "fresh": True}

    assert key != AnswerCache.key(ChatRequest.model_validate(other_text))
    assert key == AnswerCache.key(ChatRequest.model_validate(asked_again))
    assert key != AnswerCache.key(ChatRequest.model_validate({**body, "model": "qwen"}))

    # Comments and versions can change while the text does not: those cards are never cached.
    assert AnswerCache.can_cache(ChatRequest.model_validate(body))
    assert not AnswerCache.can_cache(ChatRequest.model_validate({**body, "card": "discussions"}))
    assert not AnswerCache.can_cache(ChatRequest.model_validate({**body, "card": None}))

    cache.put(key, "Launch in May.", ["insert"], "qwen/qwen3.8-27b")
    assert cache.get(key) == ("Launch in May.", ["insert"], "qwen/qwen3.8-27b")
    now[0] = 601.0
    assert cache.get(key) is None
    assert cache.hit_rate == 0.5
