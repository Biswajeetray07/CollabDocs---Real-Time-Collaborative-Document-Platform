from langchain_core.runnables import Runnable
from langchain_groq import ChatGroq
from langchain_nvidia_ai_endpoints import ChatNVIDIA

from app.config import Settings
from app.graph.build import Models
from app.graph.tools import TOOLS, propose_edits, read_references, structure_paper
from app.models import GROQ_MODELS, GROQ_OUTPUT_TOKENS
from app.resilience import CircuitBreaker, guarded, resilient


# The agent's limit includes its reasoning, and a whole roadmap is one long tool call.
AGENT_MIN_OUTPUT_TOKENS = 12_000

# With a fallback model: how long the main one may send nothing at all, not even reasoning, before
# the fallback takes over. Without one, the client's own limit (60 seconds) stays.
MAX_SILENCE_SECONDS = 45


def _chat_model(
    settings: Settings, model: str, min_output_tokens: int = 0, timeout: int | None = None
) -> ChatNVIDIA:
    """`timeout` is for each wait for the next piece of the answer, not for the whole answer."""
    options: dict = {
        "timeout": timeout,
        "model": model,
        "api_key": settings.nvidia_api_key.get_secret_value(),
        "temperature": settings.ai_temperature,
        "max_completion_tokens": max(settings.ai_max_output_tokens, min_output_tokens),
    }
    if settings.nvidia_base_url:
        options["base_url"] = settings.nvidia_base_url
    return ChatNVIDIA(**options)


def build_groq(settings: Settings) -> dict[str, Runnable]:
    """The Groq models by their id in the menu, each with its own circuit breaker: one that
    reached its limit does not stop the others. None without a key."""
    if settings.groq_api_key is None:
        return {}
    models: dict[str, Runnable] = {}
    for choice, model in GROQ_MODELS.items():
        llm = ChatGroq(
            model=model.name,
            api_key=settings.groq_api_key,
            temperature=settings.ai_temperature,
            max_tokens=GROQ_OUTPUT_TOKENS,
            timeout=30,
            # Another model answers sooner than a second try would.
            max_retries=0,
            **model.options,
        )
        models[choice] = guarded(llm, model.name, CircuitBreaker(model.name))
    return models


def build_llms(settings: Settings) -> Models:
    """
    The models for the two paths. Cards are quick single tasks, so the main model skips its
    reasoning step and answers sooner; the agent keeps reasoning to plan its tool use.
    Reasoning comes back separately from the answer text, so it is never streamed to the user.
    Each model has one circuit breaker shared by all paths, as they call the same endpoint; the
    fallback model (with its default settings) gets the tools too.
    """
    fallback_name = settings.ai_fallback_model or ""
    silence = MAX_SILENCE_SECONDS if fallback_name else None
    main = _chat_model(settings, settings.ai_model, timeout=silence)
    main_breaker = CircuitBreaker(settings.ai_model)
    fallback = _chat_model(settings, fallback_name) if fallback_name else None
    agent = _chat_model(settings, settings.ai_model, AGENT_MIN_OUTPUT_TOKENS, silence)
    agent_fallback = (
        _chat_model(settings, fallback_name, AGENT_MIN_OUTPUT_TOKENS) if fallback_name else None
    )
    fallback_breaker = CircuitBreaker(fallback_name) if fallback_name else None

    def with_fallback(primary: Runnable, backup: Runnable | None) -> Runnable:
        return resilient(
            primary, settings.ai_model, main_breaker, backup, fallback_name, fallback_breaker
        )

    thinking = {"chat_template_kwargs": {"enable_thinking": True}}
    no_thinking = {"chat_template_kwargs": {"enable_thinking": False}}
    return Models(
        cards=with_fallback(main.bind(**no_thinking), fallback),
        agent=with_fallback(
            agent.bind_tools(TOOLS).bind(**thinking),
            agent_fallback.bind_tools(TOOLS) if agent_fallback else None,
        ),
        agent_final=with_fallback(agent.bind(**thinking), agent_fallback),
        # Marking up a whole text or list is long but simple: reasoning first would take minutes.
        card_tools={
            tool.name: with_fallback(
                agent.bind_tools([tool]).bind(**no_thinking),
                agent_fallback.bind_tools([tool]) if agent_fallback else None,
            )
            for tool in (structure_paper, read_references, propose_edits)
        },
        groq=build_groq(settings),
    )
