import { useEffect, useSyncExternalStore } from 'react'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { JSONContent } from '@tiptap/react'
import type { FoundReference } from '@/features/paper/found-reference'
import type { DraftPreview } from '@/features/editor/draft-preview'
import { structureText } from '@/features/paper/structure'
import { PrivateDetails } from '@/features/resume/private-details'
import type { ProposedSubtopic } from '@/features/roadmap/proposal'
import { getErrorMessage, isApiError } from '@/lib/api/api-error'
import { onAccessTokenChange } from '@/lib/api/token-store'
import { savedChatsApi, sendFeedback, streamAssistant } from './api'
import {
  clearWriting,
  insertAnswer,
  showInDocument,
  showWriting,
  startDraft,
  type CapturedDocument,
  type EditResult,
} from './editor-bridge'
import { chosenModel, lockModel, type ModelId } from './model-choice'
import { titleOf, toSaved } from './saved-chat'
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
  SavedChat,
  StructureProposal,
} from './types'

/** The backend accepts up to 20 messages of up to 8000 characters. */
const MAX_HISTORY = 20
const MAX_CONTENT = 8_000
/** Of a proposed change's text, sent back with the conversation. */
const MAX_EDIT_TEXT = 200
/** While it waits for you it is nowhere else, and "make it shorter" is about it. */
const MAX_PENDING_TEXT = 1_500
/** Of text written for a document, which leaves room for what was said beside it. */
const MAX_DRAFT_TEXT = 7_000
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
  /** The last save failed. */
  unsaved: boolean
}

type Answer = Extract<AssistantMessage, { role: 'assistant' }>

/** What you can do with text the assistant wrote for a document. */
export type DraftAction = 'keep' | 'discard' | 'show' | 'insert'

/** The document that was open when it was said. */
const documentOf = (message: AssistantMessage) =>
  message.role === 'user' ? message.input.document?.id : message.documentId

/**
 * One conversation with the assistant, new or read back from the server. It is saved after every
 * question and answer, and keeps going (and saving) while another one is shown in the panel.
 */
export class AssistantChat {
  /** Changes if another tab went on with the same chat: then this one becomes a chat of its own. */
  id: string
  private title = ''
  private revision = 0
  private state: AssistantChatState = { messages: [], busy: false, unsaved: false }
  private readonly listeners = new Set<() => void>()
  private controller: AbortController | null = null
  private readonly workspaceId: string
  /** Once a resume was asked about, contact details are not sent for the rest of the chat. */
  private hidesDetails = false
  private readonly details = new PrivateDetails()
  /** The answers' drafts that are shown in the document now. */
  private readonly previews = new Map<string, DraftPreview>()
  /** The save that is running or waiting; the next one follows it. */
  private saving: Promise<void> = Promise.resolve()
  private saveIsWaiting = false
  /** Deleted, or you logged out: never saved again. */
  private discarded = false

  constructor(workspaceId: string, saved?: SavedChat) {
    this.workspaceId = workspaceId
    this.id = saved?.id ?? crypto.randomUUID()
    if (!saved) return
    this.title = saved.title
    this.revision = saved.revision
    this.state = { ...this.state, messages: saved.messages }
    this.hidesDetails = saved.messages.some(
      (message) => message.role === 'user' && message.input.document?.type === 'RESUME',
    )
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
    // The question at once: a refresh before the answer is complete must not lose it.
    void this.save()
  }

  /**
   * Asks the last question again. A typed question is asked about the document as it is `now`
   * (it may have changed since), and so are a paper's own cards; other cards keep the selection
   * they were run on, unless that is no longer known (a chat read back). `model` answers it in
   * place of the chosen one.
   */
  regenerate(now: CapturedDocument | null, model?: ModelId): void {
    if (this.state.busy) return
    const { messages } = this.state
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role === 'user') {
        const { earlier, ...asked } = message.input
        // Its document's text was not saved: without the document open, it is asked without one.
        const input: AssistantInput = earlier ? { ...asked, document: null } : asked
        const readsAnew = earlier || !input.card || READS_ANEW.has(input.card)
        const sameDocument = readsAnew && now?.document?.id === asked.document?.id
        // The new answer takes the place of the old one's draft.
        for (const { id } of messages.slice(index)) this.previews.get(id)?.close()
        this.set({ messages: messages.slice(0, index) })
        this.send(sameDocument && now ? { ...input, ...now } : input, true, model)
        return
      }
    }
  }

  /** Marks an answer's changes in the document, for you to accept or reject. */
  showEdits(id: string): EditResult {
    const answer = this.find(id)
    if (!answer?.edits || !answer.documentId) return 'closed'
    return showInDocument(answer.documentId, answer.edits, (editId, outcome) => {
      this.patch(id, (current) => ({
        ...current,
        edits: current.edits?.map((edit) =>
          edit.id === editId && edit.state === 'pending' ? { ...edit, state: outcome } : edit,
        ),
      }))
      void this.save()
    })
  }

  /** `insert` is for a draft that is not in the document now, such as one you discarded. */
  handleDraft(id: string, action: DraftAction): EditResult {
    if (action === 'insert') {
      const answer = this.find(id)
      if (!answer?.draft || !answer.documentId) return 'closed'
      const { draft, documentId, replaceTarget = null } = answer
      const replace = draft.place === 'selection' ? replaceTarget : null
      const result = insertAnswer(documentId, draft.text, replace)
      if (result === 'done') this.settleDraft(id, 'kept')
      return result
    }
    const preview = this.previews.get(id)
    if (!preview) return 'closed'
    if (action === 'show') preview.scrollTo()
    else if (!preview.decide(action === 'keep')) return 'read-only'
    return 'done'
  }

  /** Records a 👍/👎 on an answer. Sending it is best effort: a lost rating is not worth an error. */
  rate(id: string, rating: Rating): void {
    const answer = this.find(id)
    if (!answer?.runId || answer.rating === rating) return
    this.patch(id, (current) => ({ ...current, rating }))
    sendFeedback(this.workspaceId, answer.runId, rating).catch(() => undefined)
    void this.save()
  }

  stop(): void {
    this.controller?.abort()
  }

  /** Saves the chat as it is by then. One save at a time; those asked for meanwhile are one. */
  save(): Promise<void> {
    if (!this.saveIsWaiting) {
      this.saveIsWaiting = true
      this.saving = this.saving.then(() => {
        this.saveIsWaiting = false
        return this.write()
      })
    }
    return this.saving
  }

  /** Stops it for good. Resolves once nothing of it is being saved any more. */
  discard(): Promise<void> {
    this.discarded = true
    this.stop()
    for (const preview of [...this.previews.values()]) preview.close()
    return this.saving
  }

  /** It could not be deleted after all. */
  keep(): void {
    this.discarded = false
  }

  private async write(): Promise<void> {
    const { messages } = this.state
    if (this.discarded || messages.length === 0) return
    this.title ||= titleOf(messages)
    const chat = { title: this.title, messages: toSaved(messages) }
    try {
      try {
        await this.put({ ...chat, id: this.id, revision: this.revision })
      } catch (error) {
        if (!isApiError(error) || error.status !== 409) throw error
        // Another tab went on with this chat, or deleted it: neither may lose its messages.
        this.id = crypto.randomUUID()
        await this.put({ ...chat, id: this.id, revision: 0 })
      }
      this.set({ unsaved: false })
    } catch {
      this.set({ unsaved: true })
    }
  }

  private async put(chat: SavedChat): Promise<void> {
    this.revision = (await savedChatsApi.save(this.workspaceId, chat)).revision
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
          ? answer.content || answer.draft || answer.writing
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
      this.finishWriting(id, input)
      if (this.controller === controller) {
        this.controller = null
        this.set({ busy: false })
      }
      void this.save()
    }
  }

  /** Shows the draft in the document it was written for, if that is open. */
  private startDraft(id: string): void {
    const answer = this.find(id)
    if (!answer?.draft || !answer.documentId || answer.draft.place === 'new') return
    const replace = answer.draft.place === 'selection' ? answer.replaceTarget : null
    // A selection that cannot be replaced: it goes over the edge of an entry in a resume.
    if (replace === undefined || (answer.draft.place === 'selection' && !replace)) return
    const preview = startDraft(answer.documentId, replace, (outcome) => {
      this.previews.delete(id)
      this.settleDraft(id, outcome === 'closed' ? undefined : outcome)
    })
    if (!preview) return
    this.previews.set(id, preview)
    this.patch(id, (current) => ({
      ...current,
      draft: current.draft && { ...current.draft, inDocument: true },
    }))
  }

  /** The draft is no longer waiting in the document. */
  private settleDraft(id: string, outcome: 'kept' | 'discarded' | undefined): void {
    this.patch(id, (answer) => ({
      ...answer,
      draft: answer.draft && { ...answer.draft, inDocument: false, outcome },
    }))
    // While it is being written, it is saved when that ends.
    if (this.find(id)?.status !== 'streaming') void this.save()
  }

  /** No more is coming, whether it is complete or you stopped it: what is there is yours to decide. */
  private finishWriting(id: string, input: AssistantInput): void {
    const answer = this.find(id)
    const preview = this.previews.get(id)
    // Half a rewrite in place of the selection would lose the rest of your text.
    if (answer?.draft?.place === 'selection' && !answer.actions.includes('replace')) preview?.close()
    else preview?.finish()

    if (!answer?.writing) return
    const { edits: written = [], roadmap } = answer.writing
    if (answer.documentId) clearWriting(answer.documentId)
    // For the same reason: the last one may be half a replacement.
    const whole = written.at(-1)?.action === 'replace' ? written.slice(0, -1) : written
    const edits = this.readEdits(id, whole, input)
    this.patch(id, (current) => ({
      ...current,
      writing: undefined,
      edits: edits.length > 0 ? edits : current.edits,
      roadmap: roadmap ?? current.roadmap,
      actions: roadmap ? ['add_to_board'] : current.actions,
    }))
    if (edits.length > 0 && !this.discarded) this.showEdits(id)
  }

  private readEdits(id: string, proposals: EditProposal[], input: AssistantInput): AnswerEdit[] {
    return editsOf(id, proposals, input).map((edit) => ({
      ...edit,
      text: this.details.restore(edit.text),
    }))
  }

  private apply(id: string, event: AssistantEvent, input: AssistantInput): void {
    const restore = (text: string) => this.details.restore(text)
    const documentId = input.document?.id
    const isNewDraft = event.type === 'draft' && !this.find(id)?.draft
    if (event.type === 'step') this.previews.get(id)?.close()
    if (documentId && (event.type === 'step' || event.type === 'actions')) clearWriting(documentId)
    const problem = event.type === 'error' ? event.problem : undefined
    const free = problem?.reason === 'limit' && lockModel(problem.model, problem.retryAfter ?? 60)
    this.patch(id, (answer) => {
      switch (event.type) {
        case 'text':
          // With the text before it: a mark may arrive in two pieces.
          return { ...answer, content: restore(answer.content + event.text) }
        case 'draft': {
          const text = restore((answer.draft?.text ?? '') + event.text)
          const inDocument = answer.draft?.inDocument ?? false
          return { ...answer, draft: { text, place: event.place, inDocument } }
        }
        case 'step':
          return {
            ...answer,
            content: '',
            draft: undefined,
            writing: undefined,
            // The same again: a proposal made anew after a mistake in it.
            steps:
              answer.steps.at(-1) === event.text ? answer.steps : [...answer.steps, event.text],
          }
        case 'writing': {
          if (event.roadmap) return { ...answer, writing: { roadmap: event.roadmap } }
          const before = answer.writing?.edits?.slice(0, event.from) ?? []
          return { ...answer, writing: { edits: [...before, ...(event.edits ?? [])] } }
        }
        case 'actions':
          return {
            ...answer,
            writing: undefined,
            cutOff: event.cutOff,
            actions: event.actions,
            proposedTitle: event.title,
            roadmap: event.roadmap,
            edits: event.edits && this.readEdits(id, event.edits, input),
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

    if (isNewDraft) this.startDraft(id)
    const answer = this.find(id)
    if (event.type === 'draft') this.previews.get(id)?.write(answer?.draft?.text ?? '')
    if (event.type === 'writing' && answer?.writing?.edits && documentId) {
      showWriting(documentId, this.readEdits(id, answer.writing.edits, input))
    }
  }

  private find(id: string): Answer | undefined {
    const message = this.state.messages.find((message) => message.id === id)
    return message?.role === 'assistant' ? message : undefined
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
  if (message.draft) {
    const { text, outcome } = message.draft
    // As the assistant wrote it (FOR_DOCUMENT in ai-service/app/graph/prompts.py).
    const draft = `<for_document>\n${hide(text).slice(0, MAX_DRAFT_TEXT)}\n</for_document>`
    return [message.content, draft, outcome && `(The user ${outcome} this text.)`]
      .filter(Boolean)
      .join('\n')
  }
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
  if (message.hadApply) {
    return `${message.content}\n\n(The user saw changes to the paper with an "Apply" button. The paper as it is now shows whether they applied them.)`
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

interface OpenChat {
  /** The one in the panel. */
  chat: AssistantChat
  /** Another one is being loaded to take its place. */
  opening: boolean
}

/** Your conversations in one workspace, and which of them is in the panel. */
class AssistantChats {
  private state: OpenChat
  private readonly listeners = new Set<() => void>()
  private readonly workspaceId: string
  /** Those used in this tab. They stay as they are, with their buttons, while you look at others. */
  private readonly used = new Set<AssistantChat>()
  /** Only the latest choice counts, whichever loads first. */
  private choice = 0
  private restored = false

  constructor(workspaceId: string) {
    this.workspaceId = workspaceId
    this.state = { chat: this.add(new AssistantChat(workspaceId)), opening: true }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.state

  /** Once per page load: goes on with your last chat. */
  async restore(): Promise<void> {
    if (this.restored) return
    this.restored = true
    const { choice } = this
    try {
      const [last] = await savedChatsApi.list(this.workspaceId)
      if (last && choice === this.choice) await this.open(last.id)
    } catch {
      // Start with an empty chat; the history shows the others, or why it cannot.
    }
    if (choice === this.choice) this.set({ opening: false })
  }

  async open(id: string): Promise<void> {
    this.choice += 1
    const { choice } = this
    const known = this.find(id)
    if (known) {
      this.set({ chat: known, opening: false })
      return
    }
    this.set({ opening: true })
    try {
      const saved = await savedChatsApi.get(this.workspaceId, id)
      if (choice === this.choice) this.set({ chat: this.add(new AssistantChat(this.workspaceId, saved)) })
    } finally {
      if (choice === this.choice) this.set({ opening: false })
    }
  }

  startNew(): void {
    this.choice += 1
    const isEmpty = this.state.chat.getSnapshot().messages.length === 0
    const chat = isEmpty ? this.state.chat : this.add(new AssistantChat(this.workspaceId))
    this.set({ chat, opening: false })
  }

  async remove(id: string): Promise<void> {
    const known = this.find(id)
    // First, or a save still on its way would bring it back.
    await known?.discard()
    try {
      await savedChatsApi.remove(this.workspaceId, id)
    } catch (error) {
      known?.keep()
      throw error
    }
    if (!known) return
    this.used.delete(known)
    if (this.state.chat === known) this.startNew()
  }

  discardAll(): void {
    for (const chat of this.used) void chat.discard()
  }

  private find(id: string): AssistantChat | undefined {
    return [...this.used].find((chat) => chat.id === id)
  }

  private add(chat: AssistantChat): AssistantChat {
    this.used.add(chat)
    return chat
  }

  private set(change: Partial<OpenChat>): void {
    this.state = { ...this.state, ...change }
    for (const listener of this.listeners) listener()
  }
}

const byWorkspace = new Map<string, AssistantChats>()

// Logged out: whoever logs in next in this tab must not see these chats, nor save them as theirs.
onAccessTokenChange((token) => {
  if (token !== null) return
  for (const chats of byWorkspace.values()) chats.discardAll()
  byWorkspace.clear()
})

function chatsIn(workspaceId: string): AssistantChats {
  let chats = byWorkspace.get(workspaceId)
  if (!chats) {
    chats = new AssistantChats(workspaceId)
    byWorkspace.set(workspaceId, chats)
  }
  return chats
}

export function useAssistantChats(workspaceId: string) {
  const chats = chatsIn(workspaceId)
  const { chat, opening } = useSyncExternalStore(chats.subscribe, chats.getSnapshot)
  const state = useSyncExternalStore(chat.subscribe, chat.getSnapshot)

  useEffect(() => {
    void chats.restore()
  }, [chats])

  return { ...state, chat, chats, opening }
}
