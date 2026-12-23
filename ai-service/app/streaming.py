import asyncio
import json
import logging
import math
from collections.abc import AsyncIterator

from langchain_core.messages import AIMessage

from app.cache import AnswerCache
from app.graph.build import ANSWER_NODES
from app.graph.nodes import can_insert, can_propose_edits, card_place, roadmap_is_open
from app.graph.prompts import FOR_DOCUMENT, FOR_DOCUMENT_END
from app.graph.state import initial_state
from app.graph.tools import ToolContext
from app.live_calls import LONG_CALLS, LiveCalls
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


# A comment line, which readers of server-sent events skip.
PING = ": ping\n\n"


async def with_pings(events: AsyncIterator[str], seconds: float = 15) -> AsyncIterator[str]:
    """The same events, with a ping whenever nothing came for a while: a model can think for longer
    than the servers in between keep a silent connection open."""
    queue: asyncio.Queue[str | None] = asyncio.Queue()

    async def read() -> None:
        try:
            async for event in events:
                queue.put_nowait(event)
        finally:
            queue.put_nowait(None)

    # Read in one task of its own: waiting for the next event can then time out without ending it.
    task = asyncio.create_task(read())
    try:
        while True:
            try:
                event = await asyncio.wait_for(queue.get(), seconds)
            except TimeoutError:
                yield PING
                continue
            if event is None:
                return
            yield event
    finally:
        task.cancel()  # The user stopped the answer or closed the panel.


class ThinkFilter:
    """Removes <think>...</think> reasoning from streamed text, even when a tag is split across
    chunks."""

    OPEN, CLOSE = "<think>", "</think>"

    def __init__(self) -> None:
        self._buffer = ""
        self._inside = False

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
        return "".join(out)

    def flush(self) -> str:
        rest = "" if self._inside else self._buffer
        self._buffer = ""
        return rest


class AnswerSplitter:
    """
    Tells what the assistant says in the chat from the text it writes for a document, and gives
    both as (is_draft, text). In a typed answer the text for a document stands between marks. For an
    answer known to be all one or the other, `is_draft` says which; marks in it are just removed.
    """

    MARKS = {FOR_DOCUMENT: True, FOR_DOCUMENT_END: False}

    def __init__(self, is_draft: bool | None = None) -> None:
        self._has_marks = is_draft is None
        self._is_draft = bool(is_draft)
        self._held = ""  # may be the start of a mark
        self._at_start = True  # of the answer, or of a part of it
        self._begun: set[bool] = set()

    def feed(self, text: str, last: bool = False) -> list[tuple[bool, str]]:
        text = self._held + text
        parts: list[tuple[bool, str]] = []
        while found := [(text.find(mark), mark) for mark in self.MARKS if mark in text]:
            at, mark = min(found)
            self._add(parts, text[:at])
            text = text[at + len(mark) :]
            if self._has_marks and self._is_draft != self.MARKS[mark]:
                self._is_draft = self.MARKS[mark]
                self._at_start = True
        keep = 0 if last else max(_partial_tag_length(text, mark) for mark in self.MARKS)
        self._held = text[len(text) - keep :]
        self._add(parts, text[: len(text) - keep])
        return parts

    def _add(self, parts: list[tuple[bool, str]], text: str) -> None:
        if self._at_start:
            # Drop the blank lines a model leaves after its reasoning or a mark.
            text = text.lstrip()
            if not text:
                return
            self._at_start = False
            if self._is_draft in self._begun:
                text = f"\n\n{text}"
            self._begun.add(self._is_draft)
        if text:
            parts.append((self._is_draft, text))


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
    return LONG_CALLS.get(name, "Looking something up")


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
    Runs the graph and turns it into server-sent events: text* and draft*, then actions and done
    (or error). `text` is what the assistant says in the chat. `draft` is text the user asked for,
    with its `place`: "cursor" or "selection" in the open document, or "new" for a document still to
    be made. When the agent looks something up, a `step` event is sent for each lookup; any text
    written before it was only the agent thinking aloud, so the panel drops it and the answer starts
    over. `writing` has the changes or topics of a proposal so far, while the model writes it.
    `done` carries the run id, which the panel sends back with 👍/👎 feedback, and the model that
    answered. If the model the user chose cannot answer, `error` says why (`problem`).
    Card answers are cached; every request is logged as one run record (without content).
    """
    run = RunRecord(path=f"card:{request.card}" if request.card else "agent")
    cache_key = AnswerCache.key(request) if AnswerCache.can_cache(request) else None
    state = initial_state(request, max_document_chars)
    # Where a draft goes, and whether the answer is all draft or all chat (None: marks say which).
    is_draft: bool | None = None
    if request.card:
        place = card_place(state)
        is_draft = place is not None
    else:
        place = "cursor" if can_insert(state) else "new"

    def event_of(is_draft: bool, text: str) -> str:
        return sse("draft", {"text": text, "place": place}) if is_draft else sse("text", {"text": text})

    def live_calls() -> LiveCalls:
        can_draft = roadmap_is_open(state) and state["document"].can_edit
        return LiveCalls(can_edit=can_propose_edits(state), can_draft=can_draft)

    try:
        if cache_key and not request.fresh:
            cached = cache.get(cache_key)
            run.cache_hit_rate = cache.hit_rate
            if cached:
                text, actions, run.model = cached
                run.first_text()
                run.outcome = "cache_hit"
                yield event_of(bool(is_draft), text)
                yield sse("actions", {"actions": actions})
                yield _done(run)
                return

        think, splitter, live = ThinkFilter(), AnswerSplitter(is_draft), live_calls()
        answer: list[str] = []
        actions: list[str] = []
        cut_off = False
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
                    state, config, stream_mode=["messages", "updates"]
                ):
                    if mode == "messages":
                        message, metadata = payload
                        # AIMessage covers streamed chunks and replies a model gave in one piece.
                        if isinstance(message, AIMessage) and (
                            metadata.get("langgraph_node") in ANSWER_NODES
                        ):
                            for part in splitter.feed(think.feed(_chunk_text(message))):
                                run.first_text()
                                answer.append(part[1])
                                yield event_of(*part)
                            chunks = getattr(message, "tool_call_chunks", None) or []
                            for name, data in live.feed(chunks):
                                if name == "step":
                                    answer.clear()
                                    think, splitter = ThinkFilter(), AnswerSplitter(is_draft)
                                else:
                                    run.first_text()
                                yield sse(name, data)
                    elif mode == "updates":
                        reply = (payload.get("agent") or {}).get("messages", [None])[-1]
                        for tool_call in getattr(reply, "tool_calls", None) or []:
                            run.tool_calls += 1
                            if tool_call["name"] == "propose_document":
                                # From here on the answer is that document.
                                is_draft, place = True, "new"
                            if answer or tool_call["name"] not in live.announced:
                                yield sse("step", {"text": step_label(tool_call)})
                            answer.clear()
                            think, splitter = ThinkFilter(), AnswerSplitter(is_draft)
                        if reply is not None:
                            live = live_calls()
                        update = payload.get("finalize")
                        if update:
                            actions = update.get("actions", [])
                            cut_off = update.get("cut_off", False)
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
            tail = [(False, shown["note"])] if shown else splitter.feed(think.flush(), last=True)
            for part in tail:
                run.first_text()
                answer.append(part[1])
                yield event_of(*part)
            if not "".join(answer).strip():
                run.outcome = "error"
                yield sse("error", {"message": "The assistant gave no answer. Please ask again."})
                return
            if cache_key and not cut_off:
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
            # `cutOff`: the answer reached the model's length limit, so its end is missing.
            extras = {
                "cutOff": cut_off,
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
