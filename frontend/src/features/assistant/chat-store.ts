import { useSyncExternalStore } from 'react'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { JSONContent } from '@tiptap/react'
import type { FoundReference } from '@/features/paper/found-reference'
import { structureText } from '@/features/paper/structure'
import { PrivateDetails } from '@/features/resume/private-details'
import type { ProposedSubtopic } from '@/features/roadmap/proposal'
import { getErrorMessage } from '@/lib/api/api-error'
import { sendFeedback, streamAssistant } from './api'
import { showInDocument, type CapturedDocument, type EditResult } from './editor-bridge'
import { chosenModel, lockModel, type ModelId } from './model-choice'
import type {
  AnswerEdit,
  AnswerReferences,
  AnswerStructure,
  AssistantEvent,
  AssistantInput,
  AssistantMessage,
  AssistantRequest,
  CapturedBlock,
  CardId,
  EditProposal,
  Rating,
  StructureProposal,
} from './types'

/** The backend accepts up to 20 messages of up to 8000 characters. */
const MAX_HISTORY = 20
const MAX_CONTENT = 8_000
/** Of a proposed change's text, sent back with the conversation. */
const MAX_EDIT_TEXT = 200
/** While it waits for you it is nowhere else, and "make it shorter" is about it. */
const MAX_PENDING_TEXT = 1_500
/** Cards that are about the paper or resume as it is now, also when they are asked again. */
const READS_ANEW: ReadonlySet<CardId> = new Set<CardId>([
  'import_resume',
  'job_match',
  'resume_review',
  'structure_paper',
  'find_references',
  'paper_next',
  'paper_review',
  'section_help',
])

export interface AssistantChatState {
  messages: AssistantMessage[]
  /** An answer is on its way. */
  busy: boolean
}

type Answer = Extract<AssistantMessage, { role: 'assistant' }>

/** The document that was open when it was said. */
const documentOf = (message: AssistantMessage) =>
  message.role === 'user' ? message.input.document?.id : message.documentId

/**
 * One workspace's conversation with the assistant. Kept in memory for the session (never
 * saved), so closing and reopening the panel keeps it; "New chat" clears it.
 */
export class AssistantChat {
  private state: AssistantChatState = { messages: [], busy: false }
  private readonly listeners = new Set<() => void>()
  private controller: AbortController | null = null
  private readonly workspaceId: string
  /** Once a resume was asked about, contact details are not sent for the rest of the chat. */
  private hidesDetails = false
  private details = new PrivateDetails()

  constructor(workspaceId: string) {
    this.workspaceId = workspaceId
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.state

  /** `fresh` asks for a new answer rather than a cached one ("Ask again"). */
  send(input: AssistantInput, fresh = false, model: ModelId = chosenModel()): void {
    if (this.state.busy) return

    if (input.document?.type === 'RESUME') this.hidesDetails = true
    const hide = (text: string) => (this.hidesDetails ? this.details.hide(text) : text)

    // A resume only gets what was said about it: another one may be somebody else's.
    const resumeId = input.document?.type === 'RESUME' ? input.document.id : null
    const history = this.state.messages
      .filter((message) => message.role === 'user' || message.status === 'done')
      .filter((message) => !resumeId || documentOf(message) === resumeId)
      .map((message) => ({
        role: message.role,
        content: hide(contentOf(message, hide)).slice(0, MAX_CONTENT),
      }))
      .filter((message) => message.content.trim())

    const selection = input.document?.selection
    const question: AssistantMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: input.text,
      quote: input.card && selection ? selection.slice(0, 300) : undefined,
      input,
    }
    const answer: Answer = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: '',
      steps: [],
      status: 'streaming',
      actions: [],
      documentId: input.document?.id,
      documentType: input.document?.type,
      replaceTarget: input.replaceTarget ?? null,
    }
    this.set({ messages: [...this.state.messages, question, answer], busy: true })

    const body: AssistantRequest = {
      card: input.card ?? null,
      tone: input.tone ?? null,
      document: input.document
        ? {
            ...input.document,
            text: hide(input.document.text),
            selection: selection && hide(selection),
            beforeCursor: input.document.beforeCursor && hide(input.document.beforeCursor),
          }
        : null,
      messages: [
        ...history,
        { role: 'user' as const, content: hide(input.text).slice(0, MAX_CONTENT) },
      ].slice(-MAX_HISTORY),
      model,
      ...(fresh ? { fresh: true } : {}),
    }
    void this.run(answer.id, body, input)
  }

  /**
   * Asks the last question again. A typed question is asked about the document as it is `now`
   * (it may have changed since), and so are a paper's own cards; other cards keep the selection
   * they were run on. `model` answers it in place of the chosen one.
   */
  regenerate(now: CapturedDocument | null, model?: ModelId): void {
    if (this.state.busy) return
    const { messages } = this.state
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role === 'user') {
        const { input } = message
        const readsAnew = !input.card || READS_ANEW.has(input.card)
        const sameDocument = readsAnew && now?.document?.id === input.document?.id
        this.set({ messages: messages.slice(0, index) })
        this.send(sameDocument && now ? { ...input, ...now } : input, true, model)
        return
      }
    }
  }

  /** Marks an answer's changes in the document, for you to accept or reject. */
  showEdits(id: string): EditResult {
    const answer = this.state.messages.find((message) => message.id === id)
    if (answer?.role !== 'assistant' || !answer.edits || !answer.documentId) return 'closed'
    return showInDocument(answer.documentId, answer.edits, (editId, outcome) =>
      this.patch(id, (current) => ({
        ...current,
        edits: current.edits?.map((edit) =>
          edit.id === editId && edit.state === 'pending' ? { ...edit, state: outcome } : edit,
        ),
      })),
    )
  }

  /** Records a 👍/👎 on an answer. Sending it is best effort: a lost rating is not worth an error. */
  rate(id: string, rating: Rating): void {
    const answer = this.state.messages.find((message) => message.id === id)
    if (answer?.role !== 'assistant' || !answer.runId || answer.rating === rating) return
    this.patch(id, (current) => ({ ...current, rating }))
    sendFeedback(this.workspaceId, answer.runId, rating).catch(() => undefined)
  }

  stop(): void {
    this.controller?.abort()
  }

  clear(): void {
    this.stop()
    this.hidesDetails = false
    this.details = new PrivateDetails()
    this.set({ messages: [], busy: false })
  }

  private async run(id: string, body: AssistantRequest, input: AssistantInput): Promise<void> {
    const controller = new AbortController()
    this.controller = controller
    try {
      await streamAssistant(
        this.workspaceId,
        body,
        (event) => this.apply(id, event, input),
        controller.signal,
      )
      // The stream ended without saying it was done: keep what arrived.
      this.patch(id, (answer) =>
        answer.status === 'streaming'
          ? answer.content
            ? { ...answer, status: 'done' }
            : { ...answer, status: 'error', error: 'The answer stopped unexpectedly. Please try again.' }
          : answer,
      )
    } catch (error) {
      this.patch(id, (answer) =>
        controller.signal.aborted
          ? { ...answer, status: 'stopped' }
          : { ...answer, status: 'error', error: getErrorMessage(error) },
      )
    } finally {
      if (this.controller === controller) {
        this.controller = null
        this.set({ busy: false })
      }
    }
  }

  private apply(id: string, event: AssistantEvent, input: AssistantInput): void {
    const restore = (text: string) => this.details.restore(text)
    const problem = event.type === 'error' ? event.problem : undefined
    const free = problem?.reason === 'limit' && lockModel(problem.model, problem.retryAfter ?? 60)
    this.patch(id, (answer) => {
      switch (event.type) {
        case 'text':
          // With the text before it: a mark may arrive in two pieces.
          return { ...answer, content: restore(answer.content + event.text) }
        case 'step':
          return { ...answer, content: '', steps: [...answer.steps, event.text] }
        case 'actions':
          return {
            ...answer,
            actions: event.actions,
            proposedTitle: event.title,
            roadmap: event.roadmap,
            edits:
              event.edits &&
              editsOf(id, event.edits, input).map((edit) => ({ ...edit, text: restore(edit.text) })),
            details: event.details,
            structure: event.structure && structureOf(event.structure, input),
            references: event.references && referencesOf(event.references, input),
            searches: event.searches,
            questions: event.questions?.map(({ question, options }) => ({
              question: restore(question),
              options: options.map(restore),
            })),
          }
        case 'error':
          return {
            ...answer,
            status: 'error',
            error: free ? `${event.message} Available again ${free}.` : event.message,
            canAskAuto: problem !== undefined && problem.model !== 'nvidia',
          }
        case 'done':
          return answer.status === 'streaming'
            ? { ...answer, status: 'done', runId: event.runId, model: event.model }
            : answer
      }
    })
    // If the document was closed meanwhile, the answer's own button shows them later.
    if (event.type === 'actions' && event.edits) this.showEdits(id)
  }

  private patch(id: string, change: (answer: Answer) => Answer): void {
    this.set({
      messages: this.state.messages.map((message) =>
        message.id === id && message.role === 'assistant' ? change(message) : message,
      ),
    })
  }

  private set(change: Partial<AssistantChatState>): void {
    this.state = { ...this.state, ...change }
    for (const listener of this.listeners) listener()
  }
}

/** The AI's changes, with the blocks its numbers stand for. */
function editsOf(answerId: string, proposals: EditProposal[], input: AssistantInput): AnswerEdit[] {
  return proposals.flatMap(({ action, block: number, text }, index) => {
    const block = input.blocks?.[number - 1]
    // Only an insertion at the very start (0) has no block.
    if (!block && number !== 0) return []
    return {
      id: `${answerId}:${index}`,
      action,
      text,
      number,
      block: block ?? null,
      excerpt: block?.excerpt ?? '',
      state: 'pending' as const,
    }
  })
}

/** Which top-level block of the document each numbered block is in. */
const placesOf = (source: ProseMirrorNode, blocks: CapturedBlock[] = []) =>
  blocks.map(({ pos }) => source.resolve(pos).index(0))

/** The structure worked out for the text as it was when the question was asked. */
function structureOf(
  { parts, remove, ...details }: StructureProposal,
  { source, blocks }: AssistantInput,
): AnswerStructure | undefined {
  if (!source) return undefined
  const text = structureText(
    source.children.map((node) => node.toJSON() as JSONContent),
    placesOf(source, blocks),
    { parts, remove },
  )
  return { ...details, ...text, source }
}

function referencesOf(
  items: FoundReference[],
  { source, blocks }: AssistantInput,
): AnswerReferences | undefined {
  return source ? { items, source, places: placesOf(source, blocks) } : undefined
}

/**
 * A message as the AI gets it back: with the roadmap it drafted, so it can change that, what you
 * did with the changes it proposed, what it suggested for a blog post, or the answers it offered.
 * The AI service turns proposals back into tool calls (ai-service/app/graph/drafts.py). `hide` is
 * for the changes' own text: before it is cut short, and before it is packed as JSON.
 */
function contentOf(message: AssistantMessage, hide: (text: string) => string): string {
  if (message.role === 'user') return message.content
  if (message.edits) {
    const edits = message.edits.map(({ action, number, text, excerpt, state }) =>
      JSON.stringify({
        action,
        block: number,
        text: hide(text).slice(0, state === 'pending' ? MAX_PENDING_TEXT : MAX_EDIT_TEXT),
        was: hide(excerpt),
        state,
      }),
    )
    return [message.content, '<proposed_edits>', ...edits, '</proposed_edits>'].join('\n')
  }
  if (message.details) {
    const details = JSON.stringify(message.details)
    return [message.content, '<proposed_details>', details, '</proposed_details>'].join('\n')
  }
  if (message.structure) {
    return `${message.content}\n\n(The user saw this structure with an "Apply" button. The paper as it is now shows whether they applied it.)`
  }
  if (message.references) {
    return `${message.content}\n\n(The user saw them with an "Apply" button. The paper as it is now shows whether they applied it.)`
  }
  if (message.searches) {
    const searches = message.searches.map(({ words, purpose }) => `- ${words} (${purpose})`)
    return [
      message.content,
      '',
      '(The user saw these searches with a "Search" button. The sources of the paper as it is now show what they added.)',
      ...searches,
    ].join('\n')
  }
  if (message.questions) {
    return message.questions
      .map(({ question, options }) => [question, ...options.map((option) => `- ${option}`)].join('\n'))
      .join('\n\n')
  }
  if (!message.roadmap) return message.content
  const { underTopic, phases } = message.roadmap
  const line = ({ title, description, links }: ProposedSubtopic) =>
    [`- ${title}`, description, ...links.map(({ label, url }) => `[${label}](${url})`)]
      .filter(Boolean)
      .join(' | ')
  const outline = phases.flatMap((phase) => [
    ...(phase.title ? [`## ${phase.title}`] : []),
    ...phase.topics.flatMap((topic) => [line(topic), ...topic.subtopics.map((sub) => `  ${line(sub)}`)]),
  ])
  return [
    message.content,
    '<proposed_roadmap>',
    ...(underTopic === null ? [] : [`Under the topic: ${underTopic}`]),
    ...outline,
    '</proposed_roadmap>',
  ].join('\n')
}

const chats = new Map<string, AssistantChat>()

/** The conversation of a workspace (created on first use). */
export function assistantChatFor(workspaceId: string): AssistantChat {
  let chat = chats.get(workspaceId)
  if (!chat) {
    chat = new AssistantChat(workspaceId)
    chats.set(workspaceId, chat)
  }
  return chat
}

export function useAssistantChat(workspaceId: string): [AssistantChatState, AssistantChat] {
  const chat = assistantChatFor(workspaceId)
  return [useSyncExternalStore(chat.subscribe, chat.getSnapshot), chat]
}
