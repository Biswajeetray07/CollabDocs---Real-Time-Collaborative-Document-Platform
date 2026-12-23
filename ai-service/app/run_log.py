import json
import logging
import time
import uuid
from dataclasses import asdict, dataclass, field

from app.graph.prompts import PROMPT_VERSION

logger = logging.getLogger("ai_service")


@dataclass
class RunRecord:
    """
    One line logged per request, for watching quality, speed and cost. It never holds content:
    no document text, questions or answers.
    """

    path: str  # "card:<id>" or "agent"
    run_id: str = field(default_factory=lambda: uuid.uuid4().hex)
    prompt_version: str = PROMPT_VERSION
    model: str | None = None
    fallback_used: bool = False
    tool_calls: int = 0
    ttft_ms: int | None = None  # time to the first text the user sees
    total_ms: int | None = None
    # done | cache_hit | error | timeout | interrupted | unavailable (the chosen model) | cancelled
    outcome: str = "cancelled"
    cache_hit_rate: float | None = None
    _started: float = field(default_factory=time.monotonic, repr=False)

    def _elapsed_ms(self) -> int:
        return round((time.monotonic() - self._started) * 1000)

    def first_text(self) -> None:
        if self.ttft_ms is None:
            self.ttft_ms = self._elapsed_ms()

    def log(self) -> None:
        self.total_ms = self._elapsed_ms()
        data = {key: value for key, value in asdict(self).items() if not key.startswith("_")}
        logger.info("assistant_run %s", json.dumps(data))
