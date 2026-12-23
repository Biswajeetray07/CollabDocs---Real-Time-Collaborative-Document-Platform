from typing import Annotated, TypedDict

from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, ToolMessage
from langgraph.graph.message import add_messages

from app.graph.drafts import details_call, draft_call, edits_call
from app.schemas import ChatRequest, DocumentContext


class AgentState(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]
    card: str | None
    tone: str | None
    # The model chosen in the panel's menu (app/models.py).
    model: str
    document: DocumentContext | None
    max_document_chars: int
    # Workspace data a card loaded first (comment threads, changes), for its prompt.
    card_context: str
    # Rounds of tool calls the agent has made, so it stops looking things up after a few.
    tool_rounds: int
    # Buttons the panel shows under the answer, set by the finalize node.
    actions: list[str]
    # The written answer reached the model's length limit, so its end is missing.
    cut_off: bool
    # The title the agent gave with propose_document, for the "Create document" button.
    proposed_title: str | None
    # What propose_roadmap made, {"note", "roadmap"}, for the outline and "Add to board" button.
    proposed_roadmap: dict | None
    # What propose_edits made, {"note", "edits"}, for the changes marked in the document.
    proposed_edits: dict | None
    # What propose_post_details made, {"note", "details"}, for the titles, summary and tags to use.
    proposed_details: dict | None
    # What structure_paper made, {"note", "structure"}, for the outline and "Apply" button.
    proposed_structure: dict | None
    # What read_references made, {"note", "references"}, for the list to check and add.
    found_references: dict | None
    # What suggest_searches made, {"note", "searches"}, for the searches the user can run.
    suggested_searches: dict | None
    # What ask_user asked, {"note", "questions"}, for the answers to click.
    questions: dict | None


def conversation(request: ChatRequest) -> list[AnyMessage]:
    """The messages so far; an earlier proposal becomes the tool call that made it, answered with
    what the user did with it."""
    messages: list[AnyMessage] = []
    for number, message in enumerate(request.messages):
        if message.role == "user":
            messages.append(HumanMessage(message.content))
            continue
        call, result = draft_call(message.content, f"draft_{number}"), "The draft was shown."
        if not call:
            call, result = (
                edits_call(message.content, f"edits_{number}")
                or details_call(message.content, f"details_{number}")
                or (None, "")
            )
        if call:
            messages.append(AIMessage("", tool_calls=[call]))
            messages.append(ToolMessage(result, tool_call_id=call["id"], name=call["name"]))
        else:
            messages.append(AIMessage(message.content))
    return messages


def initial_state(request: ChatRequest, max_document_chars: int) -> AgentState:
    return {
        "messages": conversation(request),
        "card": request.card,
        "tone": request.tone,
        "model": request.model,
        "document": request.document,
        "max_document_chars": max_document_chars,
        "card_context": "",
        "tool_rounds": 0,
        "actions": [],
        "cut_off": False,
        "proposed_title": None,
        "proposed_roadmap": None,
        "proposed_edits": None,
        "proposed_details": None,
        "proposed_structure": None,
        "found_references": None,
        "suggested_searches": None,
        "questions": None,
    }
