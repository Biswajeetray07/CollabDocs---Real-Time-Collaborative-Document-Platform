"""
Keeps the assistant answering when a model misbehaves:
- a circuit breaker stops calling a model that keeps failing, for a short while;
- the fallback model takes over only if the main one fails, or goes silent, before writing anything
  the user can see. A failure part-way through an answer is reported instead, so text is never duplicated.
"""

import logging
import time
from collections.abc import Callable
from typing import Literal

from langchain_core.messages import message_chunk_to_message
from langchain_core.runnables import Runnable, RunnableConfig, RunnableLambda

logger = logging.getLogger("ai_service")

# How long a model that reached its limit is skipped when it does not say for how long.
LIMIT_PAUSE_SECONDS = 60.0

Reason = Literal["down", "limit", "too_long", "unsupported"]


class ModelUnavailable(Exception):
    """The model failed before writing anything visible, so another model may answer instead.
    `retry_after` is the number of seconds until a model that reached its limit can be used."""

    def __init__(
        self, message: str, reason: Reason = "down", retry_after: float | None = None
    ) -> None:
        super().__init__(message)
        self.reason = reason
        self.retry_after = retry_after


class AnswerInterrupted(Exception):
    """The model failed part-way through its answer; the user has already seen the start."""


class CircuitBreaker:
    """After `threshold` failures in a row, the model is skipped for `cooldown` seconds; once it
    has reached its limit, until that is over."""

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
        self._limited = False

    def allows(self) -> bool:
        return self._clock() >= self._open_until

    def unavailable(self) -> ModelUnavailable:
        """Why the model is being skipped."""
        if self._limited:
            wait = max(1.0, self._open_until - self._clock())
            return ModelUnavailable(f"{self.name} has reached its limit", "limit", wait)
        return ModelUnavailable(f"{self.name} is paused after repeated failures")

    def reached_limit(self, seconds: float) -> None:
        logger.warning("Model %s reached its limit; skipping it for %ss", self.name, seconds)
        self._limited = True
        self._open_until = max(self._open_until, self._clock() + seconds)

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
            if self.allows():
                self._limited = False
                self._open_until = self._clock() + self.cooldown


def _wait_of(error: Exception) -> float:
    """The seconds to wait that came with a "too many requests" answer."""
    headers = getattr(getattr(error, "response", None), "headers", {})
    try:
        return max(1.0, float(headers["retry-after"]))
    except (KeyError, ValueError):
        return LIMIT_PAUSE_SECONDS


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
            raise breaker.unavailable()

        reply = None
        shown = False
        try:
            async for chunk in model.astream(messages, config):
                reply = chunk if reply is None else reply + chunk
                shown = shown or bool(chunk.content)
        except Exception as error:
            # Groq's errors carry the HTTP status. Neither of these means the model is broken.
            status = getattr(error, "status_code", None)
            if status == 429:
                breaker.reached_limit(_wait_of(error))
                raise breaker.unavailable() from error
            if status == 413:
                raise ModelUnavailable(f"The request is too long for {name}", "too_long") from error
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
