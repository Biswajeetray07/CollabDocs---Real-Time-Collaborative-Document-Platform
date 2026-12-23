"""
The agent's tools. They only read, and they read as the user who asked: every call goes through
the Express API with that user's login, so they see exactly what the user may see.
The propose_ tools write nothing either (human in the loop): they offer a new document, topics for
the open roadmap, changes to the open document or a title, summary and tags for the open blog post,
which the user accepts or not. So do structure_paper and read_references, for the text pasted into a
research paper and the list of references in it. suggest_searches only gives words: the user runs them.
ask_user puts a question to them first. Each of these ends the agent's turn, except propose_document.
The loaders below are also used by the Discussions and What changed cards (fetch_context).
"""

import asyncio
import difflib
import re
import uuid
from dataclasses import dataclass
from datetime import datetime
from html import escape
from typing import Literal, NamedTuple

from langchain_core.runnables import RunnableConfig
from langchain_core.tools import tool
from pydantic import BaseModel, Field

from app.express_api import ExpressAPI, ToolUnavailable
from app.graph.paper_references import FoundReference, check_references, reference_list
from app.graph.paper_structure import (
    PaperAuthor,
    PaperFormat,
    PaperPart,
    check_details,
    check_parts,
)
from app.graph.text import block_text, find_section, neutralise_tags, number_blocks
from app.private_details import has_hidden_details, hide_details
from app.prosemirror import document_text
from app.roadmap import find_topic
from app.schemas import DocumentContext

# Longest text one tool result may give the model (about 10k tokens).
MAX_TOOL_CHARS = 40_000
SEARCH_LIMIT = 8
VERSIONS_LIMIT = 20
# Most topics and subtopics in one roadmap draft, and most documents linked from it.
MAX_PROPOSED_TOPICS = 60
MAX_LINKED_DOCUMENTS = 10
# Most changes to the open document in one proposal: the user reviews each of them.
MAX_PROPOSED_EDITS = 100
# A blog post's limits, as the backend checks them (blog.validator.ts; a title is a document name).
MAX_TITLE = 100
MAX_SUMMARY = 300
MAX_TAG = 30
MAX_TAGS = 5
MAX_PROPOSED_TITLES = 5
MAX_SEARCHES = 4
MAX_QUESTIONS = 3
MAX_OPTIONS = 5


@dataclass(frozen=True)
class ToolContext:
    """What the tools need for one request, passed in the graph's config."""

    api: ExpressAPI
    workspace_id: str
    document: DocumentContext | None
    # Of the open document, the characters the model is shown.
    max_document_chars: int = 120_000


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


class FoundDocument(NamedTuple):
    id: str
    name: str
    is_resume: bool  # its contact details are hidden from the model


async def _document_in_workspace(context: ToolContext, document_id: str) -> FoundDocument:
    """Checks the document belongs to this workspace, and the user may open it."""
    document_id = _document_id(document_id)
    details = await context.api.get(f"/api/workspaces/{context.workspace_id}/documents/{document_id}")
    return FoundDocument(
        document_id, details.get("name") or "Untitled", details.get("type") == "RESUME"
    )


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


async def load_threads(context: ToolContext, document_id: str, is_resume: bool) -> str:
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
    if is_resume:
        text = hide_details(text)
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


def tagged_changes(label_from: str, label_to: str, old: str, new: str, is_resume: bool) -> str:
    # Hidden in both, or every detail the frontend hid in the open document would be a change.
    if is_resume or has_hidden_details(new):
        old, new = hide_details(old), hide_details(new)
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
        # in=all: names AND text (the search bars use names only; the agent finds by topic)
        f"/api/workspaces/{context.workspace_id}/search",
        {"q": query, "limit": SEARCH_LIMIT, "in": "all"},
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
        if found.get("type") == "RESUME":
            snippet = hide_details(snippet)
        lines.append(f"- [{name}]({link}) id: {found['id']}" + (f" | {snippet}" if snippet else ""))
    return f"<search_results>\n{neutralise_tags(chr(10).join(lines))}\n</search_results>"


@tool
async def read_document(document_id: str, config: RunnableConfig) -> str:
    """Read a document of this workspace in full, by the id search_workspace gave for it."""
    context = tool_context(config)
    found = await _document_in_workspace(context, document_id)
    stored = await context.api.get(f"/api/documents/{found.id}/content")
    text = document_text(stored.get("content"))
    return _tagged(
        "document",
        {"title": found.name, "link": document_link(context.workspace_id, found.id)},
        hide_details(text) if found.is_resume else text,
    )


@tool
def read_section(heading: str, config: RunnableConfig) -> str:
    """Read one section of the document the user has open, by its heading. Use it when that
    document was too long to show in full and the part you need was cut off."""
    context = tool_context(config)
    document = context.document
    if document is None:
        raise ToolUnavailable("The user has no document open.")
    shown = number_blocks(document.text, document.blocks)
    section = find_section(document.text, heading, shown)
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
    found = await _document_in_workspace(context, _target(context, document_id))
    return await load_threads(context, found.id, found.is_resume)


@tool
async def list_versions(config: RunnableConfig, document_id: str | None = None) -> str:
    """List the saved versions of a document, newest first: number, name, who saved it and when.
    Leave document_id out for the document the user has open."""
    context = tool_context(config)
    found = await _document_in_workspace(context, _target(context, document_id))
    versions = await load_versions(context, found.id)
    if not versions:
        return f'"{found.name}" has no saved versions.'
    return f'Saved versions of "{found.name}":\n' + "\n".join(describe_version(v) for v in versions)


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
    found = await _document_in_workspace(context, _target(context, document_id))
    old = await version_text(context, found.id, from_version)
    if to_version is None:
        new, label = await current_text(context, found.id), "the current text"
    else:
        new, label = await version_text(context, found.id, to_version), f"version {to_version}"
    return tagged_changes(f"version {from_version}", label, old, new, found.is_resume)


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


class ProposedSubtopic(BaseModel):
    title: str = Field(description="A few words")
    description: str = Field(default="", description="One or two short sentences")
    document_ids: list[str] = Field(
        default=[], description="Ids of workspace documents to link, from search_workspace"
    )


class ProposedTopic(ProposedSubtopic):
    subtopics: list[ProposedSubtopic] = []


class ProposedPhase(BaseModel):
    title: str = Field(
        default="", description="Name of the phase; leave it out for a few topics without a phase"
    )
    topics: list[ProposedTopic] = Field(description="The phase's topics, in order")


async def _document_links(context: ToolContext, ids: list[str]) -> dict[str, dict]:
    """Links to those of the documents that exist and the user may open, by the id given."""

    async def link(given: str) -> dict | None:
        try:
            found = await _document_in_workspace(context, given)
        except ToolUnavailable:
            return None
        return {"label": found.name, "url": document_link(context.workspace_id, found.id)}

    wanted = list(dict.fromkeys(ids))[:MAX_LINKED_DOCUMENTS]
    links = await asyncio.gather(*(link(given) for given in wanted))
    return {given: found for given, found in zip(wanted, links) if found}


@tool(response_format="content_and_artifact")
async def propose_roadmap(
    phases: list[ProposedPhase],
    config: RunnableConfig,
    note: str = "",
    under_topic: str | None = None,
) -> tuple[str, dict]:
    """Show the user a draft of new topics for the roadmap they have open, as an outline they can
    add to the board with a button. It changes nothing itself. `note` is shown above the outline:
    one or two sentences, with any assumption you made. To add below an existing topic, set
    under_topic to that topic's exact title and give one phase whose topics are its new
    subtopics; leave under_topic out otherwise."""
    context = tool_context(config)
    document = context.document
    if document is None or document.type != "ROADMAP":
        raise ToolUnavailable("No roadmap is open. Tell the user to open one first.")
    if not document.can_edit:
        raise ToolUnavailable("The user can only view this roadmap, so nothing can be added.")

    parent = None
    if under_topic and under_topic.strip():
        parent = find_topic(document.text, under_topic)
        if parent is None:
            raise ToolUnavailable(
                f'The board has no topic titled "{under_topic}". Use the exact title of a topic.'
            )

    topics = [topic for phase in phases for topic in phase.topics]
    everything = [item for topic in topics for item in (topic, *topic.subtopics)]
    if not topics or any(not item.title.strip() for item in everything):
        raise ToolUnavailable("Give at least one topic, and a title for every topic.")
    if len(everything) > MAX_PROPOSED_TOPICS:
        raise ToolUnavailable(
            f"That is {len(everything)} topics; propose at most {MAX_PROPOSED_TOPICS}."
        )

    links = await _document_links(context, [id for item in everything for id in item.document_ids])

    def written(item: ProposedSubtopic) -> dict:
        return {
            "title": _one_line(item.title, 120),
            "description": _one_line(item.description, 1_000),
            "links": [links[id] for id in dict.fromkeys(item.document_ids) if id in links],
        }

    roadmap = {
        "underTopic": parent,
        "phases": [
            {
                "title": _one_line(phase.title, 120),
                "topics": [
                    {**written(topic), "subtopics": [written(sub) for sub in topic.subtopics]}
                    for topic in phase.topics
                ],
            }
            for phase in phases
            if phase.topics
        ],
    }
    shown_note = note.strip() or "Here is a draft. Check it, then add it to the board."
    return "The draft is shown to the user.", {"note": shown_note, "roadmap": roadmap}


def _one_line(text: str, limit: int) -> str:
    return " ".join(text.split())[:limit]


class ProposedEdit(BaseModel):
    action: Literal["replace", "delete", "insert_after"]
    block: int = Field(
        description="Number of the block, as shown in [brackets]; insert_after 0 adds at the start"
    )
    text: str = Field(
        default="",
        description="replace, insert_after: the new Markdown, without a block number. "
        "Keep the block's own marker (## for a heading, - for a list item). Empty for delete.",
    )


def _cited(text: str) -> set[str]:
    """The keys of the sources cited in a paper's text: "[@he2016deep, p. 5; @lee2020sleep]"."""
    citations = re.findall(r"\[@[^\]]*\]", text)
    return {key for citation in citations for key in re.findall(r"@([A-Za-z0-9_-]+)", citation)}


def _refuse_unknown_sources(document: DocumentContext, text: str) -> None:
    sources = document.paper.sources if document.paper else []
    known = _cited(document.text) | {source.partition(":")[0] for source in sources}
    unknown = sorted(_cited(text) - known)
    if unknown:
        raise ToolUnavailable(
            f"The paper has no source {', '.join(unknown)}. Write [citation needed] there instead."
        )


@tool(response_format="content_and_artifact")
def propose_edits(
    summary: str, edits: list[ProposedEdit], config: RunnableConfig
) -> tuple[str, dict]:
    """Propose changes to the document the user has open: replace, delete or add blocks by their
    numbers. The user sees each change marked in the document and accepts or rejects it; nothing
    changes before that. Give only the blocks that change, all in one call. `summary` says what
    changes in one or two sentences."""
    document = tool_context(config).document
    # A new blog post, or an emptied paper or resume, has no blocks: its draft goes in with
    # insert_after 0.
    has_text = document is not None and (
        bool(document.blocks) or document.type in ("BLOG_POST", "RESEARCH_PAPER", "RESUME")
    )
    if document is None or document.type == "ROADMAP" or not has_text:
        raise ToolUnavailable("There is no open document with text to change.")
    if not document.can_edit:
        raise ToolUnavailable("The user can only view this document, so it cannot be changed.")
    if len(edits) > MAX_PROPOSED_EDITS:
        raise ToolUnavailable(f"That is {len(edits)} changes; propose at most {MAX_PROPOSED_EDITS}.")

    last = len(document.blocks)
    changed: set[int] = set()
    kept: list[dict] = []
    for edit in edits:
        adds = edit.action == "insert_after"
        if not (0 if adds else 1) <= edit.block <= last:
            raise ToolUnavailable(f"There is no block {edit.block}; the last one is {last}.")
        text = edit.text.strip().removeprefix(f"[{edit.block}]").strip()
        if edit.action == "delete":
            text = ""
        elif not text:
            raise ToolUnavailable(f"Give the text for block {edit.block}, or delete it.")
        if document.type == "RESEARCH_PAPER":
            _refuse_unknown_sources(document, text)
        if not adds:
            if edit.block in changed:
                raise ToolUnavailable(f"Block {edit.block} is changed twice; change it once.")
            changed.add(edit.block)
            if text == block_text(document.text, document.blocks, edit.block):
                continue
        kept.append({"action": edit.action, "block": edit.block, "text": text})
    if not kept:
        raise ToolUnavailable("That changes nothing. Tell the user if nothing needs to change.")

    note = summary.strip() or "Here are the changes I suggest."
    return "The changes are shown to the user for review.", {"note": note, "edits": kept}


def _distinct(texts: list[str] | None) -> list[str]:
    """One line each, without empty ones and repeats (in any case): the first spelling stays."""
    found: dict[str, str] = {}
    for text in texts or []:
        line = " ".join(text.split())
        if line:
            found.setdefault(line.lower(), line)
    return list(found.values())


@tool(response_format="content_and_artifact")
def propose_post_details(
    config: RunnableConfig,
    note: str = "",
    titles: list[str] | None = None,
    summary: str | None = None,
    tags: list[str] | None = None,
) -> tuple[str, dict]:
    """Suggest titles to choose from, a summary or tags for the blog post the user has open. Give only
    what they asked for. The user sees a button beside each; nothing changes before they press it.
    `note` is one short sentence shown above. The summary and the tags replace the current ones, so
    repeat the tags that should stay."""
    document = tool_context(config).document
    if document is None or document.type != "BLOG_POST":
        raise ToolUnavailable("No blog post is open.")
    if not document.can_edit:
        raise ToolUnavailable("The user can only view this post, so it cannot be changed.")

    titles = _distinct(titles)[:MAX_PROPOSED_TITLES]
    summary = " ".join((summary or "").split())
    tags = _distinct([tag.strip().lstrip("#") for tag in tags or []])[:MAX_TAGS]
    if not (titles or summary or tags):
        raise ToolUnavailable("Give titles, a summary or tags.")
    if any(len(title) > MAX_TITLE for title in titles):
        raise ToolUnavailable(f"A title can have at most {MAX_TITLE} characters.")
    if len(summary) > MAX_SUMMARY:
        raise ToolUnavailable(f"The summary has {len(summary)} characters; use at most {MAX_SUMMARY}.")
    if any(len(tag) > MAX_TAG for tag in tags):
        raise ToolUnavailable(f"A tag can have at most {MAX_TAG} characters.")

    shown_note = note.strip() or "Here is what I suggest."
    details = {"titles": titles, "summary": summary, "tags": tags}
    return "The suggestions are shown to the user.", {"note": shown_note, "details": details}


@tool(response_format="content_and_artifact")
def structure_paper(
    summary: str,
    parts: list[PaperPart],
    config: RunnableConfig,
    remove: list[int] | None = None,
    title: str = "",
    authors: list[PaperAuthor] | None = None,
    keywords: list[str] | None = None,
    format: PaperFormat | None = None,
) -> tuple[str, dict]:
    """Give the text of the open research paper its structure: headings, paragraphs, lists, title,
    authors and keywords. You only say where each part begins and what it is; the app moves the
    author's own words. The user sees the result as an outline with an "Apply" button. `parts` go in
    the order of the text, and each lasts until the next one begins. Kinds:
    - heading: a heading that is in the text. Its number, like "3.1", is taken off by the app.
    - paragraph: running text. The lines a PDF broke it into are joined again. Begin a new part at
      each new paragraph and each entry of a reference list. Blocks of more than 200 characters are
      whole paragraphs and never joined, so one part can cover several of them.
    - bullet, numbered: one item of a list.
    - details: the title, authors, affiliations, emails or keywords: taken out of the text, as the
      paper shows them from title, authors and keywords below.
    - check: a table, equation or figure that copying broke. It stays as it is, and the user is told
      to repair it.
    - keep: anything to leave exactly as it is, such as whole tables.
    `remove`: blocks to drop whole, such as page numbers, running titles and headings with nothing
    under them. `title`, `authors`, `keywords`: copied from the text; leave out what it does not
    have. `format`: only if the user named one. `summary`: one or two sentences for the user."""
    context = tool_context(config)
    document = context.document
    if document is None or document.type != "RESEARCH_PAPER":
        raise ToolUnavailable("No research paper is open.")
    if not document.can_edit:
        raise ToolUnavailable("The user can only view this paper, so it cannot be changed.")
    if not document.blocks:
        raise ToolUnavailable("The paper has no text yet. Ask the user to paste it into the paper.")
    if len(number_blocks(document.text, document.blocks)) > context.max_document_chars:
        raise ToolUnavailable(
            f"The paper has more than {context.max_document_chars:,} characters, too many to structure "
            "at once. Tell the user to do it in two halves, in two papers."
        )

    checked = check_parts(document, parts, remove or [])
    details = check_details(document, title, authors or [], keywords or [])
    note = summary.strip() or "Here is the structure I found."
    if len(details["title"]) > MAX_TITLE:
        details["title"] = ""
        note += f" The title has more than {MAX_TITLE} characters, so please shorten and set it yourself."
    structure = {"parts": checked, "remove": remove or [], **details, "format": format}
    return "The structure is shown to the user.", {"note": note, "structure": structure}


@tool(response_format="content_and_artifact")
def read_references(references: list[FoundReference], config: RunnableConfig) -> tuple[str, dict]:
    """Take the typed list of references of the open research paper apart. Give one item per entry,
    in the order of the list, with only what the entry itself says, copied from it. Leave a field
    out when the entry does not have it: never add or complete anything from what you know.
    - type: ARTICLE in a journal, CONFERENCE for a paper in proceedings or a chapter of a book, BOOK
      also for a thesis or report, WEBSITE also for a preprint (container is then "arXiv").
    - authors: all that the entry names, each turned around to "Surname, First names or initials"
      as they are written there ("A. Vaswani" is "Vaswani, A."). An organisation has no comma. Leave
      out "et al.".
    - title, container: join a word that a line break split. volume, issue and pages without
      "vol.", "no." or "pp."."""
    context = tool_context(config)
    document = context.document
    if document is None or document.type != "RESEARCH_PAPER":
        raise ToolUnavailable("No research paper is open.")
    if not document.can_edit:
        raise ToolUnavailable("The user can only view this paper, so it cannot be changed.")
    found = reference_list(document)
    if found is None:
        raise ToolUnavailable('There is no text under a heading "References".')

    first, only_list = found
    checked = check_references(only_list, first, references)
    count = "one reference" if len(checked) == 1 else f"{len(checked)} references"
    note = f"I found {count}. Check them, then add them to the paper's sources."
    return "The references are shown to the user.", {"note": note, "references": checked}


class SourceSearch(BaseModel):
    words: str = Field(
        description="3-7 words in English that the title of a good source would have, no sentence"
    )
    purpose: str = Field(description="What the source should support, in a few words")


@tool(response_format="content_and_artifact")
def suggest_searches(
    searches: list[SourceSearch], config: RunnableConfig, note: str = ""
) -> tuple[str, dict]:
    """Suggest one to four searches for sources to cite in the open research paper, one for each
    claim or side of the topic. The user can change the words, runs the searches in Crossref, a
    register of published papers and books, and chooses what to add. `note` is one or two sentences
    shown above, such as what to look for in the results."""
    document = tool_context(config).document
    if document is None or document.type != "RESEARCH_PAPER":
        raise ToolUnavailable("No research paper is open.")
    if not document.can_edit:
        raise ToolUnavailable("The user can only view this paper, so no sources can be added.")
    found = {
        words.lower(): {"words": words, "purpose": _one_line(search.purpose, 200)}
        for search in searches
        if len(words := _one_line(search.words, 200)) >= 3
    }
    if not 1 <= len(found) <= MAX_SEARCHES:
        raise ToolUnavailable(f"Suggest one to {MAX_SEARCHES} different searches.")
    shown_note = note.strip() or "Here is what I would search for."
    return "The searches are shown to the user.", {
        "note": shown_note,
        "searches": list(found.values()),
    }


class Question(BaseModel):
    question: str = Field(description="One short question")
    options: list[str] = Field(
        default=[], description="2-5 likely answers of a few words; the user can also type their own"
    )


@tool(response_format="content_and_artifact")
def ask_user(questions: list[Question]) -> tuple[str, dict]:
    """Ask the user something you must know before you can go on, as one to three questions with
    answers they can click. Their answer comes back as their next message."""
    asked = [
        {
            "question": _one_line(item.question, 300),
            "options": [
                option
                for option in dict.fromkeys(_one_line(option, 100) for option in item.options)
                if option
            ][:MAX_OPTIONS],
        }
        for item in questions
        if item.question.strip()
    ]
    if not 1 <= len(asked) <= MAX_QUESTIONS:
        raise ToolUnavailable(f"Ask one to {MAX_QUESTIONS} questions.")
    note = "\n\n".join(item["question"] for item in asked)
    return "The questions are shown to the user.", {"note": note, "questions": asked}


TOOLS = [
    search_workspace,
    read_document,
    read_section,
    list_comment_threads,
    list_versions,
    compare_versions,
    propose_document,
    propose_roadmap,
    propose_edits,
    propose_post_details,
    structure_paper,
    suggest_searches,
    ask_user,
]

# Not offered to the agent: only the card "Find references" uses it, on the list alone.
CARD_ONLY_TOOLS = [read_references]

# A failed lookup becomes a short message the model can read and work around.
for _tool in [*TOOLS, *CARD_ONLY_TOOLS]:
    _tool.handle_tool_error = True
