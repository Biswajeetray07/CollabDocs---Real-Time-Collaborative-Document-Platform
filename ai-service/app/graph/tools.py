"""
The agent's tools. They only read, and they read as the user who asked: every call goes through
the Express API with that user's login, so they see exactly what the user may see.
propose_document writes nothing either: it marks the answer as a new document, which the user
creates (or not) with a button.
The loaders below are also used by the Discussions and What changed cards (fetch_context).
"""

import difflib
import uuid
from dataclasses import dataclass
from datetime import datetime
from html import escape

from langchain_core.runnables import RunnableConfig
from langchain_core.tools import tool

from app.express_api import ExpressAPI, ToolUnavailable
from app.graph.text import find_section, neutralise_tags
from app.prosemirror import document_text
from app.schemas import DocumentContext

# Longest text one tool result may give the model (about 10k tokens).
MAX_TOOL_CHARS = 40_000
SEARCH_LIMIT = 8
VERSIONS_LIMIT = 20


@dataclass(frozen=True)
class ToolContext:
    """What the tools need for one request, passed in the graph's config."""

    api: ExpressAPI
    workspace_id: str
    document: DocumentContext | None


def tool_context(config: RunnableConfig) -> ToolContext:
    return config["configurable"]["tool_context"]


def document_link(workspace_id: str, document_id: str) -> str:
    """The app's address of a document, used by the model to cite its sources."""
    return f"/w/{workspace_id}/d/{document_id}"


def _tagged(tag: str, attributes: dict[str, str], text: str, empty: str = "(empty)") -> str:
    """Workspace content in a tag it cannot close early, cut to MAX_TOOL_CHARS."""
    note = ""
    if len(text) > MAX_TOOL_CHARS:
        text = text[:MAX_TOOL_CHARS]
        note = f"\n(Cut: only the first {MAX_TOOL_CHARS:,} characters are shown.)"
    if not text.strip():
        text = empty
    attrs = "".join(f' {name}="{escape(value)}"' for name, value in attributes.items())
    return f"<{tag}{attrs}>\n{neutralise_tags(text)}\n</{tag}>{note}"


def _document_id(value: str) -> str:
    try:
        return str(uuid.UUID(value))
    except ValueError:
        raise ToolUnavailable("That is not a document id. Use an id from search_workspace.") from None


async def _document_in_workspace(context: ToolContext, document_id: str) -> tuple[str, str]:
    """Checks the document belongs to this workspace (and the user may open it); gives its id and name."""
    document_id = _document_id(document_id)
    details = await context.api.get(f"/api/workspaces/{context.workspace_id}/documents/{document_id}")
    return document_id, details.get("name") or "Untitled"


def _target(context: ToolContext, document_id: str | None) -> str:
    """The document a tool is about: the one named, or else the open one."""
    if document_id:
        return document_id
    if context.document is None:
        raise ToolUnavailable("No document is open. Give a document id from search_workspace.")
    return context.document.id


def _when(value: str | None) -> str:
    try:
        moment = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return "an unknown time"
    return f"{moment.day} {moment:%b %Y}, {moment:%H:%M} UTC"


def _person(person: dict | None) -> str:
    # Names only: email addresses are not needed to discuss a document.
    return (person or {}).get("name") or "Someone"


# Loaders shared by the tools and the cards.


async def load_threads(context: ToolContext, document_id: str) -> str:
    """The open comment threads of a document, as text."""
    data = await context.api.get(
        "/api/comments/threads", {"targetType": "DOCUMENT", "targetId": document_id}
    )
    blocks = []
    for number, thread in enumerate(data.get("threads") or [], start=1):
        quote = " ".join((thread.get("quote") or "").split())
        about = f' on "{quote[:200]}"' if quote else " on the whole document"
        lines = [f"Thread {number}{about}, started {_when(thread.get('createdAt'))}:"]
        for comment in [thread, *(thread.get("replies") or [])]:
            lines.append(f"  {_person(comment.get('author'))}: {comment.get('content', '')}")
        blocks.append("\n".join(lines))
    text = "\n\n".join(blocks)
    if data.get("hasMore"):
        text += "\n\n(There are more open threads than shown.)"
    return _tagged("comment_threads", {}, text, empty="There are no open comment threads.")


async def load_versions(context: ToolContext, document_id: str, limit: int = VERSIONS_LIMIT) -> list[dict]:
    """Saved versions of a document, newest first."""
    return await context.api.get(f"/api/documents/{document_id}/versions", {"limit": limit})


def describe_version(version: dict) -> str:
    kinds = {
        "AUTO": "kept automatically before the last editing session",
        "RESTORE": "written by restoring an older version",
    }
    how = kinds.get(version.get("kind"), f"saved by {_person(version.get('createdBy'))}")
    name = f' "{version["name"]}"' if version.get("name") else ""
    return f"Version {version.get('versionNumber')}{name}: {how}, {_when(version.get('createdAt'))}"


async def version_text(context: ToolContext, document_id: str, number: int) -> str:
    version = await context.api.get(f"/api/documents/{document_id}/versions/{int(number)}")
    return document_text(version.get("content"))


async def current_text(context: ToolContext, document_id: str) -> str:
    """The open document's text as the user sees it now, or another document's saved text."""
    if context.document and context.document.id == document_id:
        return context.document.text
    stored = await context.api.get(f"/api/documents/{document_id}/content")
    return document_text(stored.get("content"))


def changes_between(old: str, new: str) -> str:
    """The lines removed (-) and added (+), with one line around each change for context."""
    diff = difflib.unified_diff(old.split("\n"), new.split("\n"), lineterm="", n=1)
    lines = []
    for line in list(diff)[2:]:  # skip the ---/+++ file headers
        if line.startswith("@@"):
            lines.append("…")
        elif line[1:].strip():  # blank lines between blocks are noise
            lines.append(line)
    return "\n".join(lines)


def tagged_changes(label_from: str, label_to: str, old: str, new: str) -> str:
    return _tagged(
        "changes", {"from": label_from, "to": label_to}, changes_between(old, new), empty="No changes."
    )


# The tools.


@tool
async def search_workspace(query: str, config: RunnableConfig) -> str:
    """Search the documents in this workspace. It finds documents whose title or text contains the
    query as an exact phrase (not separate keywords), so search for one or two words at a time,
    e.g. "Elasticsearch" or "inverted index", never a list of keywords. Titles may not match the
    topic, so search for words likely to appear in the text. Returns up to 8 matches, each with a
    link, its id and a snippet."""
    context = tool_context(config)
    query = " ".join(query.split())[:100]
    if len(query) < 2:
        raise ToolUnavailable("Search for at least 2 characters.")

    data = await context.api.get(
        f"/api/workspaces/{context.workspace_id}/search", {"q": query, "limit": SEARCH_LIMIT}
    )
    documents = data.get("documents") or []
    if not documents:
        return (
            f'No document contains the exact phrase "{query}". '
            "Try a single word or a shorter phrase."
        )

    lines = []
    for found in documents:
        # Square brackets in a name would break the Markdown link the model copies.
        name = (found.get("name") or "Untitled").replace("[", "(").replace("]", ")")
        link = document_link(context.workspace_id, found["id"])
        snippet = " ".join((found.get("snippet") or "").split())
        lines.append(f"- [{name}]({link}) id: {found['id']}" + (f" | {snippet}" if snippet else ""))
    return f"<search_results>\n{neutralise_tags(chr(10).join(lines))}\n</search_results>"


@tool
async def read_document(document_id: str, config: RunnableConfig) -> str:
    """Read a document of this workspace in full, by the id search_workspace gave for it."""
    context = tool_context(config)
    document_id, name = await _document_in_workspace(context, document_id)
    stored = await context.api.get(f"/api/documents/{document_id}/content")
    return _tagged(
        "document",
        {"title": name, "link": document_link(context.workspace_id, document_id)},
        document_text(stored.get("content")),
    )


@tool
def read_section(heading: str, config: RunnableConfig) -> str:
    """Read one section of the document the user has open, by its heading. Use it when that
    document was too long to show in full and the part you need was cut off."""
    context = tool_context(config)
    document = context.document
    if document is None:
        raise ToolUnavailable("The user has no document open.")
    section = find_section(document.text, heading)
    if section is None:
        raise ToolUnavailable(f'The open document has no heading containing "{heading}".')
    return _tagged(
        "document",
        {"title": document.title, "link": document_link(context.workspace_id, document.id)},
        section,
    )


@tool
async def list_comment_threads(config: RunnableConfig, document_id: str | None = None) -> str:
    """List the open comment threads of a document: what each is about, the comments and the
    replies. Leave document_id out for the document the user has open."""
    context = tool_context(config)
    document_id, _ = await _document_in_workspace(context, _target(context, document_id))
    return await load_threads(context, document_id)


@tool
async def list_versions(config: RunnableConfig, document_id: str | None = None) -> str:
    """List the saved versions of a document, newest first: number, name, who saved it and when.
    Leave document_id out for the document the user has open."""
    context = tool_context(config)
    document_id, name = await _document_in_workspace(context, _target(context, document_id))
    versions = await load_versions(context, document_id)
    if not versions:
        return f'"{name}" has no saved versions.'
    return f'Saved versions of "{name}":\n' + "\n".join(describe_version(v) for v in versions)


@tool
async def compare_versions(
    from_version: int,
    config: RunnableConfig,
    to_version: int | None = None,
    document_id: str | None = None,
) -> str:
    """Show what changed in a document between a saved version (from_version) and a later one
    (to_version), or the current text if to_version is left out. Lines starting with - were
    removed and + were added. Leave document_id out for the document the user has open."""
    context = tool_context(config)
    document_id, _ = await _document_in_workspace(context, _target(context, document_id))
    old = await version_text(context, document_id, from_version)
    if to_version is None:
        new, label = await current_text(context, document_id), "the current text"
    else:
        new, label = await version_text(context, document_id, to_version), f"version {to_version}"
    return tagged_changes(f"version {from_version}", label, old, new)


def clean_title(title: object) -> str:
    """A document name the app accepts: one line, 1-100 characters."""
    return " ".join(str(title or "").split())[:100] or "Untitled document"


@tool
def propose_document(title: str) -> str:
    """Offer your answer to the user as a new document in this workspace. Use it when they ask
    you to create, draft or make a document. It creates nothing: the user sees your answer with a
    button to create the document and chooses where it goes. Call it once, before writing."""
    return (
        f'Noted: your answer will be offered as a new document titled "{clean_title(title)}". '
        "Now write the document's full content as your answer, in Markdown, without the title "
        "and without any preamble."
    )


TOOLS = [
    search_workspace,
    read_document,
    read_section,
    list_comment_threads,
    list_versions,
    compare_versions,
    propose_document,
]

# A failed lookup becomes a short message the model can read and work around.
for _tool in TOOLS:
    _tool.handle_tool_error = True
