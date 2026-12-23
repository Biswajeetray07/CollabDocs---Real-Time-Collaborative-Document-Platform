import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { DocumentType } from '@/features/documents/types'
import type { BlockRef, EditOutcome, ProposedEdit } from '@/features/editor/edit-suggestions'
import type { FoundReference } from '@/features/paper/found-reference'
import type { StructuredText, StructurePart } from '@/features/paper/structure'
import type { PaperAuthor, PaperFormat } from '@/features/paper/types'
import type { RoadmapProposal } from '@/features/roadmap/proposal'
import type { ModelId } from './model-choice'

/** Card ids the AI service knows (ai-service/app/graph/prompts.py SKILL_CARDS). */
export type CardId =
  | 'find_gaps'
  | 'structure_paper'
  | 'find_references'
  | 'paper_next'
  | 'paper_review'
  | 'section_help'
  | 'import_resume'
  | 'job_match'
  | 'resume_review'
  | 'next_steps'
  | 'progress'
  | 'summarise'
  | 'action_items'
  | 'continue'
  | 'shorter'
  | 'clearer'
  | 'fix_grammar'
  | 'change_tone'
  | 'explain'
  | 'discussions'
  | 'changes'
  | 'write'

export type Tone = 'formal' | 'casual' | 'friendly' | 'confident'

/** Buttons offered under an answer. */
export type AnswerAction = 'insert' | 'replace' | 'create_document' | 'add_to_board'

/** The open document as sent with a request (what the user can already see in their editor). */
export interface DocumentContext {
  id: string
  title: string
  type: DocumentType
  text: string
  selection?: string
  beforeCursor?: string
  canEdit: boolean
  /** The line of `text` each block starts on: the AI names the blocks to change by number. */
  blocks?: number[]
  /** Blog posts only: what stands beside the title and text. */
  post?: { summary: string; tags: string[] }
  /** Research papers only: the format, and the sources as one line each. */
  paper?: { format: PaperFormat; sources: string[] }
}

/** Suggested for the open blog post; what was not asked for is empty. */
export interface PostDetailsProposal {
  /** To choose one from. */
  titles: string[]
  summary: string
  tags: string[]
}

/** Where the parts of a paper's text begin, and what the text says about the paper. */
export interface StructureProposal {
  parts: StructurePart[]
  /** Numbered blocks to drop, such as page numbers. */
  remove: number[]
  /** Empty when there is none, or the paper is called that already. */
  title: string
  authors: PaperAuthor[]
  keywords: string[]
  /** Only if you named one. */
  format: PaperFormat | null
}

/** The same worked out for the text the question was asked about, ready to apply to it. */
export interface AnswerStructure
  extends StructuredText,
    Omit<StructureProposal, 'parts' | 'remove'> {
  source: ProseMirrorNode
}

/** The entries of a paper's typed list of references, and the text they were found in. */
export interface AnswerReferences {
  items: FoundReference[]
  source: ProseMirrorNode
  /** Which top-level block of it each numbered block is in. */
  places: number[]
}

/** Words to search for sources to cite; you can change them, and run the search. */
export interface SourceSearch {
  words: string
  /** What the source should support. */
  purpose: string
}

/** A numbered block as it was when the question was asked, and the start of its text. */
export interface CapturedBlock extends BlockRef {
  excerpt: string
}

/** A change to the open document, as the AI sends it (block numbers from 1; 0 is the start). */
export interface EditProposal {
  action: ProposedEdit['action']
  block: number
  text: string
}

/** The same change with the block it is about, and what you did with it. */
export interface AnswerEdit extends ProposedEdit {
  number: number
  excerpt: string
  state: 'pending' | EditOutcome
}

/** Text you asked for, apart from what the assistant says about it. */
export interface AnswerDraft {
  text: string
  /** Where it goes: into the open document, in place of the selection, or into a new document. */
  place: 'cursor' | 'selection' | 'new'
  /** It is shown there now, for you to keep or discard. */
  inDocument: boolean
  /** What you did with it. */
  outcome?: 'kept' | 'discarded'
}

/** A proposal so far, while the assistant is still writing it. */
export interface AnswerWriting {
  edits?: EditProposal[]
  roadmap?: RoadmapProposal
}

/** Something the AI needs to know first, with answers to click. */
export interface AssistantQuestion {
  question: string
  options: string[]
}

/** The selected text an answer may replace, as it was when the question was asked. */
export interface ReplaceTarget {
  documentId: string
  from: number
  to: number
  text: string
}

/** POST /api/workspaces/:id/assistant/chat */
export interface AssistantRequest {
  card?: CardId | null
  tone?: Tone | null
  messages: { role: 'user' | 'assistant'; content: string }[]
  document?: DocumentContext | null
  model: ModelId
  /** "Ask again": write a new answer instead of reusing a cached one. */
  fresh?: boolean
}

export type Rating = 'up' | 'down'

/** Server-sent events of the stream. */
export type AssistantEvent =
  | { type: 'text'; text: string }
  /** The next piece of text you asked for. */
  | { type: 'draft'; text: string; place: AnswerDraft['place'] }
  /** The agent is looking something up; what it wrote before was thinking aloud and is dropped. */
  | { type: 'step'; text: string }
  /** A proposal so far: `edits` are those from number `from` on, `roadmap` is all of it. */
  | { type: 'writing'; from?: number; edits?: EditProposal[]; roadmap?: RoadmapProposal }
  /**
   * `cutOff`: the end of the answer is missing. `title`: the name proposed for a new document. `roadmap`: topics drafted for the open one.
   * `edits`: changes to the open document to accept or reject. `details`: titles, a summary or tags
   * for the open blog post. `structure`: for the text of the open paper. `references`: those typed
   * in it. `searches`: for sources it could cite. `questions`: asked before going on.
   */
  | {
      type: 'actions'
      actions: AnswerAction[]
      cutOff?: boolean
      title?: string
      roadmap?: RoadmapProposal
      edits?: EditProposal[]
      details?: PostDetailsProposal
      structure?: StructureProposal
      references?: FoundReference[]
      searches?: SourceSearch[]
      questions?: AssistantQuestion[]
    }
  /**
   * `runId` identifies the answer in the AI service's log; feedback is sent with it. `model` is the
   * one that wrote it.
   */
  | { type: 'done'; runId?: string; model?: ModelId }
  /** `problem`: why the model you chose did not answer, and after how many seconds it can. */
  | { type: 'error'; message: string; problem?: ModelProblem }

export interface ModelProblem {
  model: ModelId
  reason: 'limit' | 'too_long' | 'unsupported' | 'down'
  retryAfter?: number
}

/** What a send asks for: the visible message plus what goes with it. */
export interface AssistantInput {
  /** Shown as your message (a card's label, or what you typed). */
  text: string
  card?: CardId | null
  tone?: Tone | null
  document?: DocumentContext | null
  replaceTarget?: ReplaceTarget | null
  /** The document's numbered blocks, in order (kept here, not sent). */
  blocks?: CapturedBlock[]
  /** The whole text as it was (kept here too); null for a roadmap. */
  source?: ProseMirrorNode | null
  /** Read back from a saved chat: the document's text, blocks and selection are not here. */
  earlier?: boolean
}

export type AnswerStatus = 'streaming' | 'done' | 'stopped' | 'error'

export type AssistantMessage =
  | { id: string; role: 'user'; content: string; quote?: string; input: AssistantInput }
  | {
      id: string
      role: 'assistant'
      /** What the assistant says in the chat. */
      content: string
      draft?: AnswerDraft
      writing?: AnswerWriting
      /** It reached its length limit, so its end is missing. */
      cutOff?: boolean
      /** What the agent looked up on the way, e.g. "Searching the workspace for …". */
      steps: string[]
      status: AnswerStatus
      error?: string
      /** The model you chose could not answer, but Auto can. */
      canAskAuto?: boolean
      /** The model that wrote it. */
      model?: ModelId
      actions: AnswerAction[]
      /** The name the agent proposed for the new document ("Create document"). */
      proposedTitle?: string
      /** Topics the agent drafted for the open roadmap ("Add to board"). */
      roadmap?: RoadmapProposal
      /** Changes to the open document, marked there for review. */
      edits?: AnswerEdit[]
      /** Titles, a summary or tags for the open blog post, each with a "Use" button. */
      details?: PostDetailsProposal
      /** The structure found in the open paper's text ("Apply"). */
      structure?: AnswerStructure
      /** The references typed in the open paper, to make sources of ("Apply"). */
      references?: AnswerReferences
      /** Searches for sources to cite, each with a "Search" button. */
      searches?: SourceSearch[]
      questions?: AssistantQuestion[]
      documentId?: string
      documentType?: DocumentType
      replaceTarget?: ReplaceTarget | null
      runId?: string
      /** The 👍/👎 the user gave this answer. */
      rating?: Rating
      /** Read back from a saved chat: its changes no longer know their place in the document. */
      earlier?: boolean
      /** It had a structure or references to apply, which are not saved. */
      hadApply?: boolean
    }

/** A chat in the history. */
export interface SavedChatItem {
  id: string
  title: string
  updatedAt: string
}

export interface SavedChat {
  id: string
  title: string
  messages: AssistantMessage[]
  /** Goes up with every save; a save based on an older one is refused (409). */
  revision: number
}
