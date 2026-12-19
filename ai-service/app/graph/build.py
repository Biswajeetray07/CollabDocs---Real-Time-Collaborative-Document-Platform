from typing import NamedTuple

from langchain_core.runnables import Runnable
from langgraph.graph import END, START, StateGraph
from langgraph.prebuilt import ToolNode

from app.graph.nodes import (
    after_agent,
    fetch_context,
    finalize,
    make_agent_node,
    make_skill_node,
    route_request,
)
from app.graph.state import AgentState
from app.graph.tools import TOOLS

# Nodes whose model output is the answer streamed to the user.
ANSWER_NODES = frozenset({"skill", "agent"})


class Models(NamedTuple):
    cards: Runnable  # quick card tasks, reasoning off
    agent: Runnable  # the agent, with the tools bound
    agent_final: Runnable  # the agent without tools, for its last answer


def build_graph(models: Models):
    """
    START -> route_request -> skill (card)                         -> finalize -> END
                           -> fetch_context -> skill (data card)   -> finalize -> END
                           -> agent <-> tools (typed question)     -> finalize -> END
    """
    graph = StateGraph(AgentState)
    graph.add_node("fetch_context", fetch_context)
    graph.add_node("skill", make_skill_node(models.cards))
    graph.add_node("agent", make_agent_node(models.agent, models.agent_final))
    graph.add_node("tools", ToolNode(TOOLS))
    graph.add_node("finalize", finalize)

    graph.add_conditional_edges(START, route_request, ["skill", "fetch_context", "agent"])
    graph.add_edge("fetch_context", "skill")
    graph.add_edge("skill", "finalize")
    graph.add_conditional_edges("agent", after_agent, ["tools", "finalize"])
    graph.add_edge("tools", "agent")
    graph.add_edge("finalize", END)
    return graph.compile()
