import type { AssistantMessage } from './types'

/** The backend accepts up to 200 messages; of a longer chat, the latest are saved. */
const MAX_SAVED = 200
const MAX_TITLE = 80

/** What a chat is called in the history: the start of its first question. */
export function titleOf(messages: AssistantMessage[]): string {
  const first = messages.find((message) => message.role === 'user')
  return first?.content.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE).trim() || 'New chat'
}

/**
 * The messages as they are saved. Copies of the document stay out, and so does everything that
 * points to a place in it: the document will have changed by the time the chat is read again.
 */
export function toSaved(messages: AssistantMessage[]): AssistantMessage[] {
  return messages.slice(-MAX_SAVED).map((message): AssistantMessage => {
    if (message.role === 'user') {
      const { text, card, tone, document } = message.input
      return {
        ...message,
        input: {
          text,
          card,
          tone,
          document: document && {
            id: document.id,
            title: document.title,
            type: document.type,
            canEdit: document.canEdit,
            text: '',
          },
          earlier: true,
        },
      }
    }
    return {
      ...message,
      // Nobody will be waiting for the rest of it.
      status: message.status === 'streaming' ? 'stopped' : message.status,
      draft: message.draft && { ...message.draft, inDocument: false },
      writing: undefined,
      edits: message.edits?.map((edit) => ({ ...edit, block: null })),
      replaceTarget: null,
      structure: undefined,
      references: undefined,
      hadApply: message.hadApply || Boolean(message.structure || message.references),
      earlier: true,
    }
  })
}
