from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel

from app.graph.prompts import SKILL_CARDS, Tone
from app.models import ModelChoice


class CamelModel(BaseModel):
    """Accepts the camelCase JSON the Express backend sends."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    @field_validator("*", mode="before")
    @classmethod
    def drop_half_characters(cls, value: Any) -> Any:
        """Text the browser cut to a length can begin or end with half an emoji, which is no valid
        text and would have the whole request refused."""
        if isinstance(value, list):
            return [cls.drop_half_characters(item) for item in value]
        return value.encode("utf-8", "ignore").decode() if isinstance(value, str) else value


class ChatMessage(CamelModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=8_000)


class PostDetails(CamelModel):
    """What a blog post has beside its title and text."""

    summary: str = Field(default="", max_length=300)
    tags: list[str] = Field(default=[], max_length=5)


class PaperDetails(CamelModel):
    """What a research paper has beside its title and text."""

    # IEEE, ACM, LNCS, APA or MLA; the Express backend checks the value.
    format: str = Field(max_length=10)
    # Each as one line: its key, title, authors and year.
    sources: list[Annotated[str, Field(max_length=300)]] = Field(default=[], max_length=200)


class DocumentContext(CamelModel):
    """The document open in the user's editor, sent by the frontend."""

    id: str = Field(min_length=1, max_length=64)
    title: str = Field(max_length=200)
    # The app's document type (DOCUMENT, ROADMAP, ...); the Express backend checks the value.
    type: str = Field(default="DOCUMENT", max_length=32)
    text: str = Field(max_length=300_000)
    selection: str | None = Field(default=None, max_length=8_000)
    before_cursor: str | None = Field(default=None, max_length=8_000)
    can_edit: bool = False
    # The line of `text` each block (paragraph, heading, list item, table...) starts on. Sent for
    # text documents the user can edit: propose_edits refers to blocks by number, from 1.
    blocks: list[int] = Field(default=[], max_length=50_000)
    # Blog posts only.
    post: PostDetails | None = None
    # Research papers only.
    paper: PaperDetails | None = None


class ChatRequest(CamelModel):
    workspace_id: str = Field(min_length=1, max_length=64)
    # A skill card id, or None for a typed question.
    card: str | None = None
    tone: Tone | None = None
    messages: list[ChatMessage] = Field(min_length=1, max_length=20)
    document: DocumentContext | None = None
    # The model chosen in the panel. Only "auto" may be answered by another one.
    model: ModelChoice = "auto"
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
