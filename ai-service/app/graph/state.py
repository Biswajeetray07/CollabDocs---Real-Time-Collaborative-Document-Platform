from typing import Annotated, TypedDict

from langchain_core.messages import AIMessage, AnyMessage, HumanMessage
from langgraph.graph.message import add_messages

from app.schemas import ChatRequest, DocumentContext


class AgentState(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]
    card: str | None
    tone: str | None
    document: DocumentContext | None
    max_document_chars: int
    # Workspace data a card loaded first (comment threads, changes), for its prompt.
    card_context: str
    # Rounds of tool calls the agent has made, so it stops looking things up after a few.
    tool_rounds: int
    # Buttons the panel shows under the answer, set by the finalize node.
    actions: list[str]
    # The title the agent gave with propose_document, for the "Create document" button.
    proposed_title: str | None


def initial_state(request: ChatRequest, max_document_chars: int) -> AgentState:
    return {
        "messages": [
            HumanMessage(m.content) if m.role == "user" else AIMessage(m.content)
            for m in request.messages
        ],
        "card": request.card,
        "tone": request.tone,
        "document": request.document,
        "max_document_chars": max_document_chars,
        "card_context": "",
        "tool_rounds": 0,
        "actions": [],
        "proposed_title": None,
    }
