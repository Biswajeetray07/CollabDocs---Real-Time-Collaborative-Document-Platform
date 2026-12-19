from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from pydantic.alias_generators import to_camel

from app.graph.prompts import SKILL_CARDS, Tone


class CamelModel(BaseModel):
    """Accepts the camelCase JSON the Express backend sends."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")


class ChatMessage(CamelModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=8_000)


class DocumentContext(CamelModel):
    """The document open in the user's editor, sent by the frontend."""

    id: str = Field(min_length=1, max_length=64)
    title: str = Field(max_length=200)
    text: str = Field(max_length=300_000)
    selection: str | None = Field(default=None, max_length=8_000)
    before_cursor: str | None = Field(default=None, max_length=8_000)
    can_edit: bool = False


class ChatRequest(CamelModel):
    workspace_id: str = Field(min_length=1, max_length=64)
    # A skill card id, or None for a typed question.
    card: str | None = None
    tone: Tone | None = None
    messages: list[ChatMessage] = Field(min_length=1, max_length=20)
    document: DocumentContext | None = None
    # "Ask again": write a new answer instead of reusing a cached one.
    fresh: bool = False

    @model_validator(mode="after")
    def check_card(self) -> "ChatRequest":
        if self.messages[-1].role != "user":
            raise ValueError("the last message must come from the user")
        if self.card is None:
            return self

        card = SKILL_CARDS.get(self.card)
        if card is None:
            raise ValueError(f"unknown card: {self.card}")
        if card.needs is not None and self.document is None:
            raise ValueError(f"the {self.card} card needs an open document")
        if card.needs == "selection" and not (self.document and self.document.selection):
            raise ValueError(f"the {self.card} card needs selected text")
        if self.card == "change_tone" and self.tone is None:
            raise ValueError("the change_tone card needs a tone")
        return self
