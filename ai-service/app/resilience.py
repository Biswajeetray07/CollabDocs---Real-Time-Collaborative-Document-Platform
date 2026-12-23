"""
Keeps the assistant answering when a model misbehaves:
- a circuit breaker stops calling a model that keeps failing, for a short while;
- the fallback model takes over only if the main one fails, or goes silent, before writing anything
  the user can see. A failure part-way through an answer is reported instead, so text is never duplicated.
"""

import logging
import time
from collections.abc import Callable

from langchain_core.messages import message_chunk_to_message
from langchain_core.runnables import Runnable, RunnableConfig, RunnableLambda

logger = logging.getLogger("ai_service")


class ModelUnavailable(Exception):
    """The model failed before writing anything visible, so another model may answer instead."""


class AnswerInterrupted(Exception):
    """The model failed part-way through its answer; the user has already seen the start."""


class CircuitBreaker:
    """After `threshold` failures in a row, the model is skipped for `cooldown` seconds."""

    def __init__(
        self,
        name: str,
        threshold: int = 3,
        cooldown: float = 30.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.name = name
        self.threshold = threshold
        self.cooldown = cooldown
        self._clock = clock
        self._failures = 0
        self._open_until = 0.0

    def allows(self) -> bool:
        return self._clock() >= self._open_until

    def succeeded(self) -> None:
        self._failures = 0

    def failed(self, at_once: bool = False) -> None:
        """`at_once` skips the model after this one failure."""
        self._failures += 1
        if at_once or self._failures >= self.threshold:
            logger.warning(
                "Model %s failed (%d in a row); skipping it for %ss",
                self.name,
                self._failures,
                self.cooldown,
            )
            self._failures = 0
            self._open_until = self._clock() + self.cooldown


def guarded(
    model: Runnable,
    name: str,
    breaker: CircuitBreaker,
    *,
    fallback: bool = False,
    skip_when_silent: bool = False,
) -> Runnable:
    """
    Calls `model` (streaming, so the user still sees tokens as they come) behind `breaker`.
    Raises ModelUnavailable when it is safe to try another model, AnswerInterrupted when not.
    Notes which model answered on the run record, if the request has one. With `skip_when_silent`
    one timeout is enough to skip the model for a while: an agent calls it several times for one
    question, and would wait as long each time.
    """

    async def call(messages, config: RunnableConfig):
        if not breaker.allows():
            raise ModelUnavailable(f"{name} is paused after repeated failures")

        reply = None
        shown = False
        try:
            async for chunk in model.astream(messages, config):
                reply = chunk if reply is None else reply + chunk
                shown = shown or bool(chunk.content)
        except Exception as error:
            breaker.failed(at_once=skip_when_silent and isinstance(error, TimeoutError))
            if shown:
                raise AnswerInterrupted(f"{name} stopped part-way through its answer") from error
            raise ModelUnavailable(f"{name} failed") from error
        if reply is None:
            breaker.failed()
            raise ModelUnavailable(f"{name} returned nothing")

        breaker.succeeded()
        run = (config.get("configurable") or {}).get("run")
        if run is not None:
            run.model = name
            run.fallback_used = fallback
        return message_chunk_to_message(reply)

    return RunnableLambda(call, name=name)


def resilient(
    primary: Runnable,
    primary_name: str,
    primary_breaker: CircuitBreaker,
    backup: Runnable | None = None,
    backup_name: str = "",
    backup_breaker: CircuitBreaker | None = None,
) -> Runnable:
    """The primary model, with the backup taking over only when that cannot duplicate text."""
    if backup is None or backup_breaker is None:
        return guarded(primary, primary_name, primary_breaker)
    main = guarded(primary, primary_name, primary_breaker, skip_when_silent=True)
    return main.with_fallbacks(
        [guarded(backup, backup_name, backup_breaker, fallback=True)],
        exceptions_to_handle=(ModelUnavailable,),
    )
