import { useSyncExternalStore } from 'react'
import { getErrorMessage } from '@/lib/api/api-error'
import { sendFeedback, streamAssistant } from './api'
import type {
  AssistantEvent,
  AssistantInput,
  AssistantMessage,
  AssistantRequest,
  Rating,
} from './types'

/** The backend accepts up to 20 messages of up to 8000 characters. */
const MAX_HISTORY = 20
const MAX_CONTENT = 8_000

export interface AssistantChatState {
  messages: AssistantMessage[]
  /** An answer is on its way. */
  busy: boolean
}

type Answer = Extract<AssistantMessage, { role: 'assistant' }>

/**
 * One workspace's conversation with the assistant. Kept in memory for the session (never
 * saved), so closing and reopening the panel keeps it; "New chat" clears it.
 */
export class AssistantChat {
  private state: AssistantChatState = { messages: [], busy: false }
  private readonly listeners = new Set<() => void>()
  private controller: AbortController | null = null
  private readonly workspaceId: string

  constructor(workspaceId: string) {
    this.workspaceId = workspaceId
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.state

  /** `fresh` asks for a new answer rather than a cached one ("Ask again"). */
  send(input: AssistantInput, fresh = false): void {
    if (this.state.busy) return

    const history = this.state.messages
      .filter((message) => message.role === 'user' || message.status === 'done')
      .map((message) => ({ role: message.role, content: message.content.slice(0, MAX_CONTENT) }))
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
      replaceTarget: input.replaceTarget ?? null,
    }
    this.set({ messages: [...this.state.messages, question, answer], busy: true })

    const body: AssistantRequest = {
      card: input.card ?? null,
      tone: input.tone ?? null,
      document: input.document ?? null,
      messages: [...history, { role: 'user' as const, content: input.text.slice(0, MAX_CONTENT) }].slice(
        -MAX_HISTORY,
      ),
      ...(fresh ? { fresh: true } : {}),
    }
    void this.run(answer.id, body)
  }

  /** Asks the last question again. */
  regenerate(): void {
    if (this.state.busy) return
    const { messages } = this.state
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role === 'user') {
        this.set({ messages: messages.slice(0, index) })
        this.send(message.input, true)
        return
      }
    }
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
    this.set({ messages: [], busy: false })
  }

  private async run(id: string, body: AssistantRequest): Promise<void> {
    const controller = new AbortController()
    this.controller = controller
    try {
      await streamAssistant(this.workspaceId, body, (event) => this.apply(id, event), controller.signal)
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

  private apply(id: string, event: AssistantEvent): void {
    this.patch(id, (answer) => {
      switch (event.type) {
        case 'text':
          return { ...answer, content: answer.content + event.text }
        case 'step':
          return { ...answer, content: '', steps: [...answer.steps, event.text] }
        case 'actions':
          return { ...answer, actions: event.actions, proposedTitle: event.title }
        case 'error':
          return { ...answer, status: 'error', error: event.message }
        case 'done':
          return answer.status === 'streaming'
            ? { ...answer, status: 'done', runId: event.runId }
            : answer
      }
    })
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
