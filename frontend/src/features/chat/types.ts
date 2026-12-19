/*
 * The workspace chat as the server sends it (backend workspace-chat.dto.ts). One chat per
 * workspace; dates are ISO strings.
 */

/** Null when that account was deleted. */
export interface ChatSender {
  id: string
  name: string | null
}

/** The message a reply answers; its text is a placeholder if it was deleted. */
export interface ChatReplyPreview {
  id: string
  content: string
  isDeleted: boolean
  sender: ChatSender | null
}

export interface ChatMessage {
  id: string
  chatId: string
  sender: ChatSender | null
  /** A placeholder once deleted (the original text is not sent). */
  content: string
  isDeleted: boolean
  deletedAt: string | null
  /** A document the message points to (null once deleted, or if the document was). */
  document: { id: string; name: string } | null
  replyTo: ChatReplyPreview | null
  createdAt: string
  updatedAt: string
}

/** GET …/chat/messages: newest first. */
export interface ChatMessagePage {
  messages: ChatMessage[]
  hasMore: boolean
  nextCursor: string | null
}

export interface SendMessageInput {
  content: string
  documentId?: string
  replyToMessageId?: string
}

/** Per page (the server allows 1-50). */
export const CHAT_PAGE_SIZE = 30

/** Backend limit, after trimming. */
export const MAX_MESSAGE_LENGTH = 5000
