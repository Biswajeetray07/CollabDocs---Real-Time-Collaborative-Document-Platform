from html import escape
from typing import Literal

from langchain_core.messages import AnyMessage, HumanMessage, SystemMessage
from langchain_core.runnables import Runnable, RunnableConfig

from app.graph.prompts import AGENT_PROMPT, OUT_OF_LOOKUPS, SKILL_CARDS, SYSTEM_PROMPT
from app.graph.state import AgentState
from app.express_api import ToolUnavailable
from app.graph.text import headings, neutralise_tags
from app.graph.tools import (
    ToolContext,
    clean_title,
    describe_version,
    load_threads,
    load_versions,
    tagged_changes,
    tool_context,
    version_text,
)
from app.schemas import DocumentContext

# Rounds of tool calls the agent may make before it must answer with what it has.
MAX_TOOL_ROUNDS = 5


def document_context(document: DocumentContext | None, max_chars: int) -> str:
    if document is None:
        return ""

    text = document.text
    note = ""
    if len(text) > max_chars:
        text = text[:max_chars]
        outline = "\n".join(headings(document.text)[:200])
        note = (
            f"\n(The document is long: only its first {max_chars:,} characters are shown. "
            "Its headings are listed below; read a cut section with read_section.)"
        )
        if outline:
            note += f"\n<document_outline>\n{neutralise_tags(outline)}\n</document_outline>"

    parts = [
        f'<document title="{escape(document.title)}">\n{neutralise_tags(text)}\n</document>{note}'
    ]
    if document.selection:
        parts.append(f"<selection>\n{neutralise_tags(document.selection)}\n</selection>")
    if document.before_cursor:
        parts.append(
            f"<before_cursor>\n{neutralise_tags(document.before_cursor)}\n</before_cursor>"
        )
    return "\n\n".join(parts)


def system_message(state: AgentState, extra: str = "") -> SystemMessage:
    parts = [SYSTEM_PROMPT + extra]
    context = document_context(state["document"], state["max_document_chars"])
    if context:
        parts.append(f"The user has this document open:\n\n{context}")
    if state["card_context"]:
        parts.append(f"Loaded from the workspace for this request:\n\n{state['card_context']}")
    return SystemMessage("\n\n".join(parts))


def skill_messages(state: AgentState) -> list[AnyMessage]:
    """The conversation so far, with the card's instruction in place of its short label."""
    card = SKILL_CARDS[state["card"]]
    *history, last = state["messages"]
    instruction = card.prompt.format(request=last.content, tone=state["tone"] or "")
    return [system_message(state), *history, HumanMessage(instruction)]


def route_request(state: AgentState) -> Literal["skill", "fetch_context", "agent"]:
    """
    Cards with a fixed task take the skill path, loading workspace data first when they need it
    (comments, versions); typed questions go to the agent, which looks things up itself.
    """
    card = SKILL_CARDS.get(state["card"] or "")
    if card is None:
        return "agent"
    return "fetch_context" if card.context else "skill"


async def _changes_since_last_version(context: ToolContext, document: DocumentContext) -> str:
    versions = await load_versions(context, document.id, limit=1)
    if not versions:
        return "This document has no saved versions yet, so there is nothing to compare it with."
    latest = versions[0]
    old = await version_text(context, document.id, latest["versionNumber"])
    changes = tagged_changes(
        f"version {latest['versionNumber']}", "the current text", old, document.text
    )
    return f"Compared with {describe_version(latest)}.\n{changes}"


async def fetch_context(state: AgentState, config: RunnableConfig) -> dict:
    """Loads what a card needs from the workspace, as the user, before its single model call."""
    card = SKILL_CARDS[state["card"]]
    context = tool_context(config)
    document = state["document"]
    try:
        if card.context == "discussions":
            loaded = await load_threads(context, document.id)
        else:
            loaded = await _changes_since_last_version(context, document)
    except ToolUnavailable as error:
        what = "comments" if card.context == "discussions" else "version history"
        loaded = f"(The {what} could not be loaded: {error}) Tell the user."
    return {"card_context": loaded}


def make_skill_node(llm: Runnable):
    async def skill(state: AgentState, config: RunnableConfig) -> dict:
        reply = await llm.ainvoke(skill_messages(state), config)
        return {"messages": [reply]}

    return skill


def make_agent_node(llm_with_tools: Runnable, llm_without_tools: Runnable):
    """
    The agent answers typed questions, looking things up with its tools as it needs. Once it has
    used its rounds of lookups it gets the model without tools, so it has to answer.
    """

    async def agent(state: AgentState, config: RunnableConfig) -> dict:
        out_of_lookups = state["tool_rounds"] >= MAX_TOOL_ROUNDS
        llm = llm_without_tools if out_of_lookups else llm_with_tools
        extra = AGENT_PROMPT + (OUT_OF_LOOKUPS if out_of_lookups else "")
        reply = await llm.ainvoke([system_message(state, extra), *state["messages"]], config)
        used_tools = bool(getattr(reply, "tool_calls", None))
        return {"messages": [reply], "tool_rounds": state["tool_rounds"] + int(used_tools)}

    return agent


def after_agent(state: AgentState) -> Literal["tools", "finalize"]:
    """Runs the tools the agent asked for, or finishes when it has answered."""
    last = state["messages"][-1]
    if state["tool_rounds"] > MAX_TOOL_ROUNDS:
        return "finalize"
    return "tools" if getattr(last, "tool_calls", None) else "finalize"


def proposed_title(messages: list[AnyMessage]) -> str | None:
    """The title of the document the agent proposed while answering the last question, if any."""
    for message in reversed(messages):
        if isinstance(message, HumanMessage):
            return None
        for call in reversed(getattr(message, "tool_calls", None) or []):
            if call.get("name") == "propose_document":
                return clean_title((call.get("args") or {}).get("title"))
    return None


def finalize(state: AgentState) -> dict:
    """Chooses the buttons shown under the answer."""
    document = state["document"]
    can_edit = bool(document and document.can_edit)
    card = SKILL_CARDS.get(state["card"]) if state["card"] else None
    title = None if card else proposed_title(state["messages"])
    action = card.action if card else ("create_document" if title else "insert")

    actions: list[str] = []
    if action == "replace" and can_edit:
        actions.append("replace")
    if action in ("insert", "create_document") and can_edit:
        actions.append("insert")
    if action == "create_document":
        actions.append("create_document")
    return {"actions": actions, "proposed_title": title}
