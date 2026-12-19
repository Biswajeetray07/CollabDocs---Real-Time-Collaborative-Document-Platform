from langchain_core.runnables import Runnable
from langchain_nvidia_ai_endpoints import ChatNVIDIA

from app.config import Settings
from app.graph.build import Models
from app.graph.tools import TOOLS
from app.resilience import CircuitBreaker, resilient


def _chat_model(settings: Settings, model: str) -> ChatNVIDIA:
    options: dict = {
        "model": model,
        "api_key": settings.nvidia_api_key.get_secret_value(),
        "temperature": settings.ai_temperature,
        "max_completion_tokens": settings.ai_max_output_tokens,
    }
    if settings.nvidia_base_url:
        options["base_url"] = settings.nvidia_base_url
    return ChatNVIDIA(**options)


def build_llms(settings: Settings) -> Models:
    """
    The models for the two paths. Cards are quick single tasks, so the main model skips its
    reasoning step and answers sooner; the agent keeps reasoning to plan its tool use.
    Reasoning comes back separately from the answer text, so it is never streamed to the user.
    Each model has one circuit breaker shared by all paths, as they call the same endpoint; the
    fallback model (with its default settings) gets the tools too.
    """
    main = _chat_model(settings, settings.ai_model)
    main_breaker = CircuitBreaker(settings.ai_model)
    fallback_name = settings.ai_fallback_model or ""
    fallback = _chat_model(settings, fallback_name) if fallback_name else None
    fallback_breaker = CircuitBreaker(fallback_name) if fallback_name else None

    def with_fallback(primary: Runnable, backup: Runnable | None) -> Runnable:
        return resilient(
            primary, settings.ai_model, main_breaker, backup, fallback_name, fallback_breaker
        )

    thinking = {"chat_template_kwargs": {"enable_thinking": True}}
    return Models(
        cards=with_fallback(main.bind(chat_template_kwargs={"enable_thinking": False}), fallback),
        agent=with_fallback(
            main.bind_tools(TOOLS).bind(**thinking),
            fallback.bind_tools(TOOLS) if fallback else None,
        ),
        agent_final=with_fallback(main.bind(**thinking), fallback),
    )
