import asyncio
import json
import logging
import math
from collections.abc import AsyncIterator

from langchain_core.messages import AIMessage

from app.cache import AnswerCache
from app.graph.build import ANSWER_NODES
from app.graph.prompts import FOR_DOCUMENT
from app.graph.state import initial_state
from app.graph.tools import ToolContext
from app.models import choice_of, label_of
from app.resilience import AnswerInterrupted, ModelUnavailable
from app.run_log import RunRecord
from app.schemas import ChatRequest

logger = logging.getLogger("ai_service")

UNAVAILABLE = "The assistant is unavailable right now. Please try again."

# Why the model the user chose did not answer, by ModelUnavailable.reason.
PROBLEMS = {
    "limit": "{model} has reached its limit for now.",
    "too_long": "This is too long for {model}. Auto and NVIDIA can read more.",
    "unsupported": "{model} can't do this. It needs Auto or NVIDIA.",
    "down": "{model} isn't answering right now.",
}


class ThinkFilter:
    """Removes <think>...</think> reasoning and the mark for document text from streamed text, even
    when a tag is split across chunks."""

    OPEN, CLOSE = "<think>", "</think>"
    MARKS = (FOR_DOCUMENT, FOR_DOCUMENT.replace("<", "</"))

    def __init__(self) -> None:
        self._buffer = ""
        self._held = ""  # may be the start of a mark
        self._inside = False
        self._started = False

    def feed(self, text: str) -> str:
        self._buffer += text
        out: list[str] = []
        while True:
            if self._inside:
                end = self._buffer.find(self.CLOSE)
                if end == -1:
                    # Keep just enough to recognise a closing tag split across chunks.
                    self._buffer = self._buffer[-(len(self.CLOSE) - 1) :]
                    break
                self._buffer = self._buffer[end + len(self.CLOSE) :]
                self._inside = False
            else:
                start = self._buffer.find(self.OPEN)
                if start == -1:
                    keep = _partial_tag_length(self._buffer, self.OPEN)
                    out.append(self._buffer[: len(self._buffer) - keep])
                    self._buffer = self._buffer[len(self._buffer) - keep :]
                    break
                out.append(self._buffer[:start])
                self._buffer = self._buffer[start + len(self.OPEN) :]
                self._inside = True
        return self._emit("".join(out))

    def flush(self) -> str:
        rest = "" if self._inside else self._buffer
        self._buffer = ""
        return self._emit(rest, last=True)

    def _emit(self, text: str, last: bool = False) -> str:
        text = self._held + text
        for mark in self.MARKS:
            text = text.replace(mark, "")
        keep = 0 if last else max(_partial_tag_length(text, mark) for mark in self.MARKS)
        self._held = text[len(text) - keep :]
        text = text[: len(text) - keep]
        # Drop the blank lines a model leaves after its reasoning, before the answer starts.
        if not self._started:
            text = text.lstrip()
            self._started = bool(text)
        return text


def _partial_tag_length(text: str, tag: str) -> int:
    """Length of the longest end of `text` that could be the start of `tag`."""
    for length in range(min(len(tag) - 1, len(text)), 0, -1):
        if text.endswith(tag[:length]):
            return length
    return 0


def sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def _done(run: RunRecord) -> str:
    """The last event: the run id for feedback, and which model of the menu answered."""
    return sse("done", {"runId": run.run_id, **({"model": choice_of(run.model)} if run.model else {})})


def _problem(choice: str, error: ModelUnavailable) -> str:
    """The error event for a chosen model that could not answer, with when it can again."""
    problem: dict = {"model": choice, "reason": error.reason}
    if error.retry_after is not None:
        problem["retryAfter"] = math.ceil(error.retry_after)
    message = PROBLEMS[error.reason].format(model=label_of(choice))
    return sse("error", {"message": message, "problem": problem})


def _chunk_text(chunk: AIMessage) -> str:
    if isinstance(chunk.content, str):
        return chunk.content
    return "".join(
        part.get("text", "") for part in chunk.content if isinstance(part, dict)
    )


def _short(value: object, limit: int = 60) -> str:
    text = " ".join(str(value or "").split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def step_label(tool_call: dict) -> str:
    """What the panel shows while the agent looks something up."""
    args = tool_call.get("args") or {}
    name = tool_call.get("name")
    if name == "search_workspace":
        return f"Searching the workspace for “{_short(args.get('query'))}”"
    if name == "read_document":
        return "Reading a document"
    if name == "read_section":
        return f"Reading the section “{_short(args.get('heading'))}”"
    if name == "list_comment_threads":
        return "Reading the comments"
    if name == "list_versions":
        return "Looking at the version history"
    if name == "compare_versions":
        return f"Comparing with version {_short(args.get('from_version'))}"
    if name == "propose_document":
        return f"Preparing a new document “{_short(args.get('title'))}”"
    if name == "propose_roadmap":
        return "Drafting the roadmap"
    if name == "propose_edits":
        return "Preparing the changes"
    if name == "propose_post_details":
        return "Writing suggestions for the post"
    if name == "structure_paper":
        return "Working out the structure of the text"
    if name == "read_references":
        return "Checking the references against your list"
    if name == "suggest_searches":
        return "Choosing words to search for"
    if name == "ask_user":
        return "Checking something with you first"
    return "Looking something up"


async def stream_chat(
    graph,
    request: ChatRequest,
    *,
    max_document_chars: int,
    timeout_seconds: int,
    tool_context: ToolContext,
    cache: AnswerCache,
) -> AsyncIterator[str]:
    """
    Runs the graph and turns it into server-sent events: text*, then actions and done (or error).
    When the agent looks something up, a `step` event is sent for each lookup; any text written
    before it was only the agent thinking aloud, so the panel drops it and the answer starts over.
    `done` carries the run id, which the panel sends back with 👍/👎 feedback, and the model that
    answered. If the model the user chose cannot answer, `error` says why (`problem`).
    Card answers are cached; every request is logged as one run record (without content).
    """
    run = RunRecord(path=f"card:{request.card}" if request.card else "agent")
    cache_key = AnswerCache.key(request) if AnswerCache.can_cache(request) else None
    try:
        if cache_key and not request.fresh:
            cached = cache.get(cache_key)
            run.cache_hit_rate = cache.hit_rate
            if cached:
                text, actions, run.model = cached
                run.first_text()
                run.outcome = "cache_hit"
                yield sse("text", {"text": text})
                yield sse("actions", {"actions": actions})
                yield _done(run)
                return

        think = ThinkFilter()
        answer: list[str] = []
        actions: list[str] = []
        title: str | None = None
        draft: dict | None = None
        edits: dict | None = None
        details: dict | None = None
        structure: dict | None = None
        references: dict | None = None
        searches: dict | None = None
        questions: dict | None = None
        config = {"configurable": {"tool_context": tool_context, "run": run}}
        try:
            async with asyncio.timeout(timeout_seconds):
                async for mode, payload in graph.astream(
                    initial_state(request, max_document_chars),
                    config,
                    stream_mode=["messages", "updates"],
                ):
                    if mode == "messages":
                        message, metadata = payload
                        # AIMessage covers streamed chunks and replies a model gave in one piece.
                        if isinstance(message, AIMessage) and (
                            metadata.get("langgraph_node") in ANSWER_NODES
                        ):
                            text = think.feed(_chunk_text(message))
                            if text:
                                run.first_text()
                                answer.append(text)
                                yield sse("text", {"text": text})
                    elif mode == "updates":
                        reply = (payload.get("agent") or {}).get("messages", [None])[-1]
                        for tool_call in getattr(reply, "tool_calls", None) or []:
                            run.tool_calls += 1
                            answer.clear()
                            think = ThinkFilter()
                            yield sse("step", {"text": step_label(tool_call)})
                        update = payload.get("finalize")
                        if update:
                            actions = update.get("actions", [])
                            title = update.get("proposed_title")
                            draft = update.get("proposed_roadmap")
                            edits = update.get("proposed_edits")
                            details = update.get("proposed_details")
                            structure = update.get("proposed_structure")
                            references = update.get("found_references")
                            searches = update.get("suggested_searches")
                            questions = update.get("questions")

            # A proposal or question comes with its own words, in place of a written answer.
            shown = questions or structure or references or edits or searches or details or draft
            tail = shown["note"] if shown else think.flush()
            if tail:
                run.first_text()
                answer.append(tail)
                yield sse("text", {"text": tail})
            if not "".join(answer).strip():
                run.outcome = "error"
                yield sse("error", {"message": "The assistant gave no answer. Please ask again."})
                return
            if cache_key and "".join(answer).strip():
                cache.put(cache_key, "".join(answer), actions, run.model)
            run.outcome = "done"
            # `title`: the name the agent proposed for a new document (propose_document).
            # `roadmap`: the topics it drafted for the open roadmap (propose_roadmap).
            # `edits`: changes to the open document for the user to accept or reject (propose_edits).
            # `details`: titles, a summary or tags for the open blog post (propose_post_details).
            # `structure`: where the parts of the open paper's text begin (structure_paper).
            # `references`: the entries of its typed list of references (read_references).
            # `searches`: words to search for sources to cite, for the user to run (suggest_searches).
            # `questions`: what it needs to know first, with answers to click (ask_user).
            extras = {
                "title": title,
                "roadmap": draft and draft["roadmap"],
                "edits": edits and edits["edits"],
                "details": details and details["details"],
                "structure": structure and structure["structure"],
                "references": references and references["references"],
                "searches": searches and searches["searches"],
                "questions": questions and questions["questions"],
            }
            yield sse(
                "actions",
                {"actions": actions, **{name: value for name, value in extras.items() if value}},
            )
            yield _done(run)
        except TimeoutError:
            run.outcome = "timeout"
            yield sse("error", {"message": "The assistant took too long to answer. Please try again."})
        except AnswerInterrupted:
            logger.warning("Assistant answer interrupted", exc_info=True)
            run.outcome = "interrupted"
            yield sse("error", {"message": "The answer was cut off. Please ask again."})
        except ModelUnavailable as error:
            logger.warning("No model could answer: %s", error)
            run.outcome = "unavailable"
            if request.model == "auto":
                yield sse("error", {"message": UNAVAILABLE})
            else:
                yield _problem(request.model, error)
        except Exception:
            logger.exception("Assistant request failed")
            run.outcome = "error"
            yield sse("error", {"message": UNAVAILABLE})
    finally:
        # Also runs when the user stops the answer or closes the panel (outcome "cancelled").
        run.log()
