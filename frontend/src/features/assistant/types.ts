/** Card ids the AI service knows (ai-service/app/graph/prompts.py SKILL_CARDS). */
export type CardId =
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
export type AnswerAction = 'insert' | 'replace' | 'create_document'

/** The open document as sent with a request (what the user can already see in their editor). */
export interface DocumentContext {
  id: string
  title: string
  text: string
  selection?: string
  beforeCursor?: string
  canEdit: boolean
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
  /** "Ask again": write a new answer instead of reusing a cached one. */
  fresh?: boolean
}

export type Rating = 'up' | 'down'

/** Server-sent events of the stream. */
export type AssistantEvent =
  | { type: 'text'; text: string }
  /** The agent is looking something up; text sent before it was a draft and is dropped. */
  | { type: 'step'; text: string }
  /** `title`: the name the agent proposed for a new document. */
  | { type: 'actions'; actions: AnswerAction[]; title?: string }
  /** `runId` identifies the answer in the AI service's log; feedback is sent with it. */
  | { type: 'done'; runId?: string }
  | { type: 'error'; message: string }

/** What a send asks for: the visible message plus what goes with it. */
export interface AssistantInput {
  /** Shown as your message (a card's label, or what you typed). */
  text: string
  card?: CardId | null
  tone?: Tone | null
  document?: DocumentContext | null
  replaceTarget?: ReplaceTarget | null
}

export type AnswerStatus = 'streaming' | 'done' | 'stopped' | 'error'

export type AssistantMessage =
  | { id: string; role: 'user'; content: string; quote?: string; input: AssistantInput }
  | {
      id: string
      role: 'assistant'
      content: string
      /** What the agent looked up on the way, e.g. "Searching the workspace for …". */
      steps: string[]
      status: AnswerStatus
      error?: string
      actions: AnswerAction[]
      /** The name the agent proposed for the new document ("Create document"). */
      proposedTitle?: string
      documentId?: string
      replaceTarget?: ReplaceTarget | null
      runId?: string
      /** The 👍/👎 the user gave this answer. */
      rating?: Rating
    }
