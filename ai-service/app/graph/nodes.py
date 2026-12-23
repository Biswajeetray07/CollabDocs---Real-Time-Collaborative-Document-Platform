import re
from collections.abc import Mapping
from html import escape
from typing import Literal

from langchain_core.messages import (
    AIMessage,
    AnyMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
)
from langchain_core.runnables import Runnable, RunnableConfig

from app.graph.drafts import draft_call
from app.graph.paper_references import reference_list
from app.graph.prompts import (
    AGENT_PROMPT,
    BLOG_AGENT_PROMPT,
    BLOG_PROMPT,
    CHAT_INSERT_PROMPT,
    CHAT_NEW_PROMPT,
    CHAT_PROMPT,
    CUT_OFF,
    EDIT_PROMPT,
    FOR_DOCUMENT,
    INSERT_PROMPT,
    NO_REFERENCES,
    OUT_OF_LOOKUPS,
    PAPER_AGENT_PROMPT,
    PAPER_GUIDE_PROMPT,
    PAPER_PROMPT,
    PRD_AGENT_PROMPT,
    PRD_PROMPT,
    RESUME_AGENT_PROMPT,
    RESUME_PROMPT,
    ROADMAP_AGENT_PROMPT,
    ROADMAP_PROMPT,
    SKILL_CARDS,
    SYSTEM_PROMPT,
    SkillCard,
)
from app.graph.state import AgentState
from app.express_api import ToolUnavailable
from app.graph.text import headings, neutralise_tags, number_blocks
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
from app.models import GROQ_MAX_CHARS, GROQ_MODELS, auto_order
from app.resilience import AnswerInterrupted, ModelUnavailable
from app.schemas import DocumentContext

# Where text the user asked for goes: into the open document, at the cursor or in place of the
# selection, or into a document still to be made.
Place = Literal["cursor", "selection", "new"]

# Rounds of tool calls the agent may make before it must answer with what it has.
MAX_TOOL_ROUNDS = 5

# What Groq's models get of the conversation, and of the text on each side of a selection.
GROQ_HISTORY = 6
AROUND_SELECTION = 1_000


def document_context(
    document: DocumentContext | None, max_chars: int, numbered: bool = False
) -> str:
    if document is None:
        return ""

    text = number_blocks(document.text, document.blocks) if numbered else document.text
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
    if document.post:
        details = (
            f"Summary: {document.post.summary or '(none)'}\n"
            f"Tags: {', '.join(document.post.tags) or '(none)'}"
        )
        parts.append(f"<post_details>\n{neutralise_tags(details)}\n</post_details>")
    if document.paper:
        sources = "\n".join(f"- {source}" for source in document.paper.sources) or "(none yet)"
        details = f"Format: {document.paper.format}\nSources:\n{sources}"
        parts.append(f"<paper_details>\n{neutralise_tags(details)}\n</paper_details>")
    if document.selection:
        parts.append(f"<selection>\n{neutralise_tags(document.selection)}\n</selection>")
    if document.before_cursor:
        parts.append(
            f"<before_cursor>\n{neutralise_tags(document.before_cursor)}\n</before_cursor>"
        )
    return "\n\n".join(parts)


def roadmap_is_open(state: AgentState) -> bool:
    document = state["document"]
    return document is not None and document.type == "ROADMAP"


def prd_is_open(state: AgentState) -> bool:
    document = state["document"]
    return document is not None and document.type == "PRD"


def blog_is_open(state: AgentState) -> bool:
    document = state["document"]
    return document is not None and document.type == "BLOG_POST"


def paper_is_open(state: AgentState) -> bool:
    document = state["document"]
    return document is not None and document.type == "RESEARCH_PAPER"


def resume_is_open(state: AgentState) -> bool:
    document = state["document"]
    return document is not None and document.type == "RESUME"


def can_insert(state: AgentState) -> bool:
    """Whether an answer can go into the open document. Text has no place on a roadmap's board."""
    document = state["document"]
    return document is not None and document.can_edit and not roadmap_is_open(state)


def card_place(state: AgentState) -> Place | None:
    """Where the answer to a card goes when it is nothing but text to use; None for one to read."""
    card = SKILL_CARDS[state["card"]]
    if card.action == "create_document":
        return "new"
    if not can_insert(state):
        return None
    if card.action == "replace":
        return "selection"
    return "cursor" if card.at_cursor else None


def can_propose_edits(state: AgentState) -> bool:
    """Whether the open document has text the agent can propose changes to. A new blog post is
    empty (a new PRD has its headings), and is drafted with proposals too. So is a paper or resume
    whose ready-made headings were deleted."""
    starts_empty = blog_is_open(state) or paper_is_open(state) or resume_is_open(state)
    return can_insert(state) and (bool(state["document"].blocks) or starts_empty)


def system_message(state: AgentState, extra: str = "", numbered: bool = False) -> SystemMessage:
    document = state["document"]
    about_type = ""
    if roadmap_is_open(state):
        about_type = ROADMAP_PROMPT
    elif prd_is_open(state):
        about_type = PRD_PROMPT
    elif blog_is_open(state):
        about_type = BLOG_PROMPT
    elif paper_is_open(state):
        about_type = PAPER_PROMPT
    elif resume_is_open(state):
        about_type = RESUME_PROMPT
    parts = [SYSTEM_PROMPT + about_type + extra]
    context = document_context(document, state["max_document_chars"], numbered)
    if context:
        parts.append(f"The user has this document open:\n\n{context}")
    if state["card_context"]:
        parts.append(f"Loaded from the workspace for this request:\n\n{state['card_context']}")
    return SystemMessage("\n\n".join(parts))


def card_instruction(state: AgentState, card: SkillCard) -> HumanMessage:
    """The card's prompt, with what the user wrote where it asks for that."""
    asked = next(m for m in reversed(state["messages"]) if isinstance(m, HumanMessage))
    request = neutralise_tags(asked.content)
    return HumanMessage(card.prompt.format(request=request, tone=state["tone"] or ""))


def skill_messages(state: AgentState) -> list[AnyMessage]:
    """The conversation so far, with the card's instruction in place of its short label."""
    card = SKILL_CARDS[state["card"]]
    return [system_message(state), *state["messages"][:-1], card_instruction(state, card)]


def near_selection(document: DocumentContext) -> DocumentContext:
    """The document with only the text around the selection, or its start if that is not found."""
    selection = document.selection or ""
    start = max(document.text.find(selection[:100]), 0)
    text = document.text[max(start - AROUND_SELECTION, 0) : start + len(selection) + AROUND_SELECTION]
    return document.model_copy(update={"text": text})


def groq_messages(state: AgentState) -> list[AnyMessage]:
    """The same request made short: Groq's limits are small. Typed questions are answered without
    tools, so earlier tool calls are left out."""
    card = SKILL_CARDS.get(state["card"] or "")
    if card and card.needs == "selection":
        state = {**state, "document": near_selection(state["document"])}
    *earlier, asked = state["messages"]
    said = [m for m in earlier if m.content and not isinstance(m, ToolMessage)]
    extra = ""
    if card is None:
        extra = CHAT_PROMPT
        if can_insert(state):
            extra += CHAT_INSERT_PROMPT
        elif state["document"] is None:
            extra += CHAT_NEW_PROMPT
    question = card_instruction(state, card) if card else asked
    return [system_message(state, extra), *said[-GROQ_HISTORY:], question]


def route_request(state: AgentState) -> Literal["skill", "fetch_context", "agent"]:
    """
    Cards with a fixed task take the skill path, loading workspace data first when they need it
    (comments, versions); typed questions go to the agent, which looks things up itself. So do
    the cards answered by calling a tool. Groq's models have no tools: once one of them is
    chosen, everything takes the skill path.
    """
    card = SKILL_CARDS.get(state["card"] or "")
    if card is None or card.tool:
        return "skill" if state["model"] in GROQ_MODELS else "agent"
    return "fetch_context" if card.context else "skill"


async def _changes_since_last_version(context: ToolContext, document: DocumentContext) -> str:
    versions = await load_versions(context, document.id, limit=1)
    if not versions:
        return "This document has no saved versions yet, so there is nothing to compare it with."
    latest = versions[0]
    old = await version_text(context, document.id, latest["versionNumber"])
    changes = tagged_changes(
        f"version {latest['versionNumber']}",
        "the current text",
        old,
        document.text,
        is_resume=document.type == "RESUME",
    )
    return f"Compared with {describe_version(latest)}.\n{changes}"


async def fetch_context(state: AgentState, config: RunnableConfig) -> dict:
    """Loads what a card needs from the workspace, as the user, before its single model call."""
    card = SKILL_CARDS[state["card"]]
    context = tool_context(config)
    document = state["document"]
    try:
        if card.context == "discussions":
            loaded = await load_threads(context, document.id, is_resume=document.type == "RESUME")
        else:
            loaded = await _changes_since_last_version(context, document)
    except ToolUnavailable as error:
        what = "comments" if card.context == "discussions" else "version history"
        loaded = f"(The {what} could not be loaded: {error}) Tell the user."
    return {"card_context": loaded}


async def ask_groq(
    state: AgentState, groq: Mapping[str, Runnable], config: RunnableConfig
) -> AnyMessage | None:
    """
    The answer of the chosen Groq model, or with Auto of the first one that can answer. None
    leaves it to NVIDIA. A model the user chose is never replaced: ModelUnavailable says why it
    cannot answer.
    """
    chosen = state["model"] if state["model"] in GROQ_MODELS else None
    if chosen is None and state["model"] != "auto":
        return None
    card = SKILL_CARDS.get(state["card"] or "")
    if chosen and card and card.tool:
        raise ModelUnavailable(f"{chosen} has no tools", "unsupported")
    if chosen and chosen not in groq:
        raise ModelUnavailable("GROQ_API_KEY is not set")

    messages = groq_messages(state)
    if sum(len(message.content) for message in messages) > GROQ_MAX_CHARS:
        if chosen:
            raise ModelUnavailable(f"The request is too long for {chosen}", "too_long")
        return None
    for model in [chosen] if chosen else auto_order(state["card"]):
        if model not in groq:
            continue
        try:
            return await groq[model].ainvoke(messages, config)
        except ModelUnavailable:
            if chosen:
                raise
    return None


def make_skill_node(llm: Runnable, groq: Mapping[str, Runnable] | None = None):
    """Answers with one call: by a Groq model if it can, otherwise by `llm`."""

    async def skill(state: AgentState, config: RunnableConfig) -> dict:
        reply = await ask_groq(state, groq or {}, config)
        if reply is None:
            reply = await llm.ainvoke(skill_messages(state), config)
        return {"messages": [reply]}

    return skill


def cut_off_tool_call(reply: AnyMessage) -> bool:
    """
    A tool call that is not whole. One that hit the output limit can still look valid (its JSON
    is closed while parsing), with its last topics missing.
    """
    if getattr(reply, "invalid_tool_calls", None):
        return True
    return bool(getattr(reply, "tool_calls", None)) and (
        reply.response_metadata.get("finish_reason") == "length"
    )


def with_draft_as_call(reply: AnyMessage) -> AnyMessage:
    """A roadmap the model wrote as text, turned into the propose_roadmap call it should be."""
    if getattr(reply, "tool_calls", None) or not isinstance(reply.content, str):
        return reply
    call = draft_call(reply.content, "draft_from_text")
    return AIMessage("", id=reply.id, tool_calls=[call]) if call else reply


def tool_card(state: AgentState) -> SkillCard | None:
    """The card that was clicked, if it is answered by calling its tool."""
    card = SKILL_CARDS.get(state["card"] or "")
    return card if card and card.tool else None


def since_last_question(messages: list[AnyMessage]) -> list[AnyMessage]:
    """The tool calls made for the last question so far, and their results."""
    last = max(index for index, message in enumerate(messages) if isinstance(message, HumanMessage))
    return messages[last + 1 :]


def agent_prompt(state: AgentState, can_edit: bool) -> str:
    """What the agent needs to know for a typed question, by what is open."""
    prompt = AGENT_PROMPT
    if roadmap_is_open(state):
        prompt += ROADMAP_AGENT_PROMPT
    elif can_insert(state):
        prompt += INSERT_PROMPT
    if can_edit:
        prompt += EDIT_PROMPT
        if prd_is_open(state):
            prompt += PRD_AGENT_PROMPT
        elif blog_is_open(state):
            prompt += BLOG_AGENT_PROMPT
        elif paper_is_open(state):
            prompt += PAPER_AGENT_PROMPT + PAPER_GUIDE_PROMPT
        elif resume_is_open(state):
            prompt += RESUME_AGENT_PROMPT
    return prompt


def make_agent_node(
    llm_with_tools: Runnable,
    llm_without_tools: Runnable,
    card_llms: Mapping[str, Runnable] | None = None,
):
    """
    The agent answers typed questions, looking things up with its tools as it needs. Once it has
    used its rounds of lookups it gets the model without tools, so it has to answer. `card_llms`
    has, by the name of the tool, the models of the cards that are answered with one tool: they
    only know that tool, and answer sooner.
    """

    async def agent(state: AgentState, config: RunnableConfig) -> dict:
        out_of_lookups = state["tool_rounds"] >= MAX_TOOL_ROUNDS
        card = tool_card(state)
        if card and card.tool == "read_references":
            found = reference_list(state["document"])
            if found is None:
                return {"messages": [AIMessage(NO_REFERENCES)]}
            state = {**state, "document": found[1]}
        llm = (card_llms or {}).get(card.tool, llm_with_tools) if card else llm_with_tools
        if out_of_lookups:
            llm = llm_without_tools
        numbered = can_propose_edits(state)
        extra = card.guide if card else agent_prompt(state, numbered)
        if out_of_lookups:
            extra += OUT_OF_LOOKUPS
        asked = state["messages"]
        if card:
            asked = [card_instruction(state, card), *since_last_question(asked)]
        messages = [system_message(state, extra, numbered), *asked]
        reply = await llm.ainvoke(messages, config)
        if cut_off_tool_call(reply):
            reply = await llm.ainvoke([*messages, HumanMessage(CUT_OFF)], config)
            if cut_off_tool_call(reply):
                raise AnswerInterrupted("The model's tool call was cut off twice")
        if roadmap_is_open(state) and not out_of_lookups:
            reply = with_draft_as_call(reply)
        used_tools = bool(getattr(reply, "tool_calls", None))
        return {"messages": [reply], "tool_rounds": state["tool_rounds"] + int(used_tools)}

    return agent


def after_agent(state: AgentState) -> Literal["tools", "finalize"]:
    """Runs the tools the agent asked for, or finishes when it has answered."""
    last = state["messages"][-1]
    if state["tool_rounds"] > MAX_TOOL_ROUNDS:
        return "finalize"
    return "tools" if getattr(last, "tool_calls", None) else "finalize"


def after_tools(state: AgentState) -> Literal["agent", "finalize"]:
    """A proposal or a question is the answer: the user goes on from there (human in the loop).
    Anything else goes back to the agent."""
    shown = (
        "propose_roadmap",
        "propose_edits",
        "propose_post_details",
        "structure_paper",
        "read_references",
        "suggest_searches",
        "ask_user",
    )
    return "finalize" if any(made_by(name, state["messages"]) for name in shown) else "agent"


def made_by(tool: str, messages: list[AnyMessage]) -> dict | None:
    """What a tool made for the last question, if anything (a refused call has no artifact)."""
    for message in reversed(messages):
        if isinstance(message, HumanMessage):
            return None
        if isinstance(message, ToolMessage) and message.name == tool and message.artifact:
            return message.artifact
    return None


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
    """Chooses what is shown with the answer: a question, a proposal to accept, or buttons."""
    answer = state["messages"][-1]
    cut_off = answer.response_metadata.get("finish_reason") == "length"
    nothing = {
        "actions": [],
        "cut_off": cut_off,
        "proposed_title": None,
        "proposed_roadmap": None,
        "proposed_edits": None,
        "proposed_details": None,
        "proposed_structure": None,
        "found_references": None,
        "suggested_searches": None,
        "questions": None,
    }
    # A question comes first: what was proposed beside it may depend on the answer.
    questions = made_by("ask_user", state["messages"])
    if questions:
        return {**nothing, "questions": questions}
    structure = made_by("structure_paper", state["messages"])
    if structure:
        return {**nothing, "proposed_structure": structure}
    references = made_by("read_references", state["messages"])
    if references:
        return {**nothing, "found_references": references}
    edits = made_by("propose_edits", state["messages"])
    if edits:
        return {**nothing, "proposed_edits": edits}
    searches = made_by("suggest_searches", state["messages"])
    if searches:
        return {**nothing, "suggested_searches": searches}
    details = made_by("propose_post_details", state["messages"])
    if details:
        return {**nothing, "proposed_details": details}
    draft = made_by("propose_roadmap", state["messages"])
    if draft:
        return {**nothing, "actions": ["add_to_board"], "proposed_roadmap": draft}

    can_edit = can_insert(state)
    card = SKILL_CARDS.get(state["card"]) if state["card"] else None
    title = None if card else proposed_title(state["messages"])
    if card:
        action = card.action
    elif title:
        action = "create_document"
    elif FOR_DOCUMENT in re.sub(r"<think>.*?(</think>|$)", "", str(answer.content), flags=re.DOTALL):
        # Most typed questions are only to be read; the model marks text for a document.
        action = "insert" if can_edit else "create_document"
    else:
        action = None

    is_offered = {
        # In place of the selection, half an answer would lose the rest of the user's text.
        "replace": can_edit and not cut_off,
        "insert": can_edit,
        "create_document": True,
    }
    actions = [action] if action and is_offered[action] else []
    return {**nothing, "actions": actions, "proposed_title": title}
