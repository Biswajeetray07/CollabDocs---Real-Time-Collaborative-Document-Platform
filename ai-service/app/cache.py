import hashlib
import json
import time
from collections import OrderedDict
from collections.abc import Callable

from app.graph.prompts import PROMPT_VERSION, SKILL_CARDS
from app.schemas import ChatRequest


class AnswerCache:
    """
    Card answers kept in memory for a few minutes, so clicking the same card on the same text
    again answers instantly and costs no model call. Only cards are cached (typed questions can
    look things up, and those results change). "Ask again" skips the cache.
    """

    def __init__(
        self,
        ttl_seconds: float = 600,
        max_entries: int = 500,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.ttl_seconds = ttl_seconds
        self.max_entries = max_entries
        self._clock = clock
        self._entries: OrderedDict[str, tuple[float, str, list[str], str | None]] = OrderedDict()
        self.hits = 0
        self.misses = 0

    @staticmethod
    def can_cache(request: ChatRequest) -> bool:
        """Cards whose answer depends only on the request. Cards that load comments or versions
        are not cached: those can change while the document text stays the same. Nor are answers
        made with a tool, which are more than the text and buttons kept here."""
        card = SKILL_CARDS.get(request.card or "")
        return card is not None and card.context is None and card.tool is None

    @staticmethod
    def key(request: ChatRequest) -> str:
        """Everything the answer depends on, including the prompt version, hashed."""
        payload = request.model_dump(exclude={"fresh"})
        payload["prompt_version"] = PROMPT_VERSION
        return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()

    def get(self, key: str) -> tuple[str, list[str], str | None] | None:
        """The text, its buttons and the model that wrote it."""
        entry = self._entries.get(key)
        if entry is None or entry[0] < self._clock():
            self._entries.pop(key, None)
            self.misses += 1
            return None
        self.hits += 1
        return entry[1], entry[2], entry[3]

    def put(self, key: str, text: str, actions: list[str], model: str | None = None) -> None:
        self._entries[key] = (self._clock() + self.ttl_seconds, text, actions, model)
        self._entries.move_to_end(key)
        while len(self._entries) > self.max_entries:
            self._entries.popitem(last=False)

    @property
    def hit_rate(self) -> float | None:
        total = self.hits + self.misses
        return round(self.hits / total, 3) if total else None
