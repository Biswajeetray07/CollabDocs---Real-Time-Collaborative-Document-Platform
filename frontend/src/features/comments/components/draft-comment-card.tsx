import { useEffect, useRef } from 'react'
import { useAddComment } from '../hooks'
import { DRAFT_ID, type CommentDraft, type CommentUiStore } from '../editor/comment-ui-store'
import { CommentComposer } from './comment-composer'

interface DraftCommentCardProps {
  workspaceId: string
  documentId: string
  store: CommentUiStore
  draft: CommentDraft
  /** Beside the text already: no quote. */
  hideQuote?: boolean
}

/** Writing the first comment on the chosen text; posting starts the conversation. */
export function DraftCommentCard({
  workspaceId,
  documentId,
  store,
  draft,
  hideQuote = false,
}: DraftCommentCardProps) {
  const add = useAddComment(workspaceId, documentId)
  const cardRef = useRef<HTMLElement>(null)
  const key = draft.anchor.start + draft.anchor.end

  // Ready to type, without scrolling: the card may not be in its place beside the text yet.
  useEffect(() => {
    cardRef.current?.querySelector('textarea')?.focus({ preventScroll: true })
  }, [key])

  return (
    <article
      ref={cardRef}
      data-thread-id={DRAFT_ID}
      aria-label="New comment"
      className="flex flex-col gap-3 rounded-card bg-canvas p-3 shadow-popover ring-2 ring-amber ring-inset"
    >
      {!hideQuote && (
        <blockquote className="line-clamp-3 border-l-2 border-amber-line pl-2.5 text-small wrap-break-word whitespace-pre-line text-ink-muted">
          {draft.quote}
        </blockquote>
      )}
      <CommentComposer
        // A new selection starts a fresh box.
        key={key}
        label="Comment on the chosen text"
        placeholder="Add a comment…"
        submitLabel="Comment"
        onSubmit={async (content) => {
          const created = await add.mutateAsync({
            content,
            anchor: draft.anchor,
            quote: draft.quote,
          })
          store.finishDraft(created.id)
        }}
        onCancel={() => store.cancelDraft()}
      />
    </article>
  )
}
