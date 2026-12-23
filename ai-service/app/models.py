"""
The models of the panel's menu. Groq's are free and fast but have small limits, one set for each
model, so they get short tasks. Everything else goes to the NVIDIA models named in .env.
"""

from dataclasses import dataclass, field
from typing import Literal

ModelChoice = Literal["auto", "gpt-oss-20b", "qwen", "gpt-oss-120b", "nvidia"]


@dataclass(frozen=True)
class GroqModel:
    name: str  # Groq's id
    label: str  # as in the panel's menu
    options: dict[str, str] = field(default_factory=dict)


GROQ_MODELS: dict[str, GroqModel] = {
    # The GPT models always reason; only how much can be chosen.
    "gpt-oss-20b": GroqModel("openai/gpt-oss-20b", "GPT-OSS 20B", {"reasoning_effort": "low"}),
    "qwen": GroqModel(
        "qwen/qwen3.8-27b", "Qwen 3.8", {"reasoning_effort": "none", "reasoning_format": "hidden"}
    ),
    "gpt-oss-120b": GroqModel(
        "openai/gpt-oss-120b", "GPT-OSS 120B", {"reasoning_effort": "medium"}
    ),
}

# Groq allows 8,000 tokens a minute for each model, counting the question and the answer. A token
# is about four characters of English.
GROQ_OUTPUT_TOKENS = 3_000
GROQ_MAX_CHARS = 20_000

_QUICK_CARDS = {"shorter", "clearer", "fix_grammar", "change_tone"}
_HARD_CARDS = {
    "find_gaps",
    "job_match",
    "paper_next",
    "paper_review",
    "resume_review",
    "section_help",
}


def auto_order(card: str | None) -> list[str]:
    """The Groq models Auto tries for a card: the one that suits it, then the others."""
    best = "gpt-oss-20b" if card in _QUICK_CARDS else "gpt-oss-120b" if card in _HARD_CARDS else "qwen"
    return [best, *(model for model in GROQ_MODELS if model != best)]


def label_of(choice: str) -> str:
    return GROQ_MODELS[choice].label if choice in GROQ_MODELS else "NVIDIA"


def choice_of(name: str) -> str:
    """Which model of the menu a provider's model id stands for."""
    return next((choice for choice, model in GROQ_MODELS.items() if model.name == name), "nvidia")
