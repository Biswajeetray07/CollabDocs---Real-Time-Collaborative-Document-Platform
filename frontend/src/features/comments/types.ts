export interface CommentPerson {
  id: string
  name: string | null
  email: string
}

/** Where a line or selection comment sits: sticky positions in the live document (base64). */
export interface CommentAnchor {
  start: string
  end: string
}

/** One comment (backend CommentDTO): a conversation's first comment, or a reply. */
export interface DocumentComment {
  id: string
  content: string
  authorId: string
  author: CommentPerson
  targetType: 'DOCUMENT'
  targetId: string
  /** Line or selection comments only (first comments). */
  anchor: CommentAnchor | null
  /** The text that was selected when the conversation started. */
  quote: string | null
  /** Replies: the conversation's first comment. */
  parentId: string | null
  /** First comments only, while resolved. resolvedBy: null if that account was deleted. */
  resolvedAt: string | null
  resolvedBy: CommentPerson | null
  /** When the text was last edited; null if never. */
  editedAt: string | null
  createdAt: string
  updatedAt: string
}

/** A conversation: its first comment and the replies, oldest first. */
export interface CommentThread extends DocumentComment {
  replies: DocumentComment[]
}

/** GET /comments/threads: every open conversation, oldest first. */
export interface OpenThreads {
  threads: CommentThread[]
  /** More open conversations exist than the server returns at once (500). */
  hasMore: boolean
}

/** GET /comments/threads/resolved: one page, newest conversation first. */
export interface ResolvedThreadsPage {
  items: CommentThread[]
  nextCursor: string | null
  hasMore: boolean
}

/** What a new comment is: general, on some text, or a reply. */
export type NewComment =
  | { content: string }
  | { content: string; anchor: CommentAnchor; quote: string }
  | { content: string; parentId: string }

/** The server's limits, also enforced by the forms. */
export const MAX_COMMENT_LENGTH = 5000
export const MAX_QUOTE_LENGTH = 1000
