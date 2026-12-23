import { useState } from 'react'
import { CheckIcon, UndoIcon } from '@/components/icons'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { cn } from '@/lib/cn'
import { formatDateTime } from '@/lib/format'
import { useAddComment, useEditComment, useResolveThread } from '../hooks'
import type { CommentPerson, CommentThread, DocumentComment } from '../types'
import { CommentComposer } from './comment-composer'

const displayName = (person: CommentPerson) => person.name?.trim() || person.email

interface CommentThreadCardProps {
  workspaceId: string
  documentId: string
  thread: CommentThread
  /** The signed-in user (their own comments can be edited and deleted). */
  meId: string
  /** Your permission allows commenting: replying, resolving, editing your own. */
  canComment: boolean
  /** You are a workspace owner or admin: you may delete anyone's comments. */
  canDeleteAny: boolean
  /** Asks before deleting (the list owns the dialog). */
  onDelete: (comment: DocumentComment) => void
  /** The conversation being read (its text is highlighted strongest). */
  active?: boolean
  /** Any click in the card makes it the one being read. */
  onActivate?: () => void
  /** The quote becomes a button that shows the text in the document. */
  onShowText?: () => void
  /** Beside the text already: no quote. */
  hideQuote?: boolean
}

/** One conversation: the quoted text, its comments, replies and Resolve / Reopen. */
export function CommentThreadCard({
  workspaceId,
  documentId,
  thread,
  meId,
  canComment,
  canDeleteAny,
  onDelete,
  active = false,
  onActivate,
  onShowText,
  hideQuote = false,
}: CommentThreadCardProps) {
  const toast = useToast()
  const add = useAddComment(workspaceId, documentId)
  const resolve = useResolveThread(workspaceId, documentId)
  const [replying, setReplying] = useState(false)
  const resolved = thread.resolvedAt !== null

  function setResolved(next: boolean) {
    resolve.mutate(
      { thread, resolved: next },
      {
        onError: (error) =>
          toast.error(
            next ? 'Could not resolve the conversation' : 'Could not reopen the conversation',
            describeError(error),
          ),
      },
    )
  }

  const item = (comment: DocumentComment) => {
    const isOwn = comment.authorId === meId
    return (
      <CommentItem
        key={comment.id}
        workspaceId={workspaceId}
        documentId={documentId}
        comment={comment}
        isOwn={isOwn}
        canEdit={isOwn && canComment}
        canDelete={canDeleteAny || (isOwn && canComment)}
        onDelete={() => onDelete(comment)}
      />
    )
  }

  return (
    <article
      data-thread-id={thread.id}
      onClick={onActivate}
      className={cn(
        'flex flex-col gap-3 rounded-card bg-canvas p-3 ring-inset',
        // Amber, like the text the conversation is on.
        active ? 'shadow-popover ring-2 ring-amber' : 'ring-1 ring-line',
      )}
    >
      {thread.quote &&
        !hideQuote &&
        (onShowText ? (
          <button
            type="button"
            title="Show in the document"
            onClick={onShowText}
            className="rounded-chip text-left hover:bg-amber-wash"
          >
            <Quote text={thread.quote} />
          </button>
        ) : (
          <Quote text={thread.quote} />
        ))}

      {item(thread)}

      {thread.replies.length > 0 && (
        <ol className="flex flex-col gap-3 border-l border-line pl-3">
          {thread.replies.map((reply) => (
            <li key={reply.id}>{item(reply)}</li>
          ))}
        </ol>
      )}

      {resolved && (
        <p className="text-caption text-ink-faint">
          Resolved{thread.resolvedBy ? ` by ${displayName(thread.resolvedBy)}` : ''}
          {thread.resolvedAt ? `, ${formatDateTime(thread.resolvedAt)}` : ''}
        </p>
      )}

      {canComment &&
        (replying && !resolved ? (
          <CommentComposer
            label="Reply"
            placeholder="Reply…"
            submitLabel="Reply"
            autoFocus
            onSubmit={async (content) => {
              await add.mutateAsync({ content, parentId: thread.id })
              setReplying(false)
            }}
            onCancel={() => setReplying(false)}
          />
        ) : (
          <div className="flex items-center gap-1">
            {!resolved && (
              <Button variant="ghost" size="sm" onClick={() => setReplying(true)}>
                Reply
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              icon={
                resolved ? <UndoIcon className="size-4" /> : <CheckIcon className="size-4" />
              }
              onClick={() => setResolved(!resolved)}
            >
              {resolved ? 'Reopen' : 'Resolve'}
            </Button>
          </div>
        ))}
    </article>
  )
}

function Quote({ text }: { text: string }) {
  return (
    <blockquote className="line-clamp-3 border-l-2 border-amber-line pl-2.5 text-small wrap-break-word whitespace-pre-line text-ink-muted">
      {text}
    </blockquote>
  )
}

interface CommentItemProps {
  workspaceId: string
  documentId: string
  comment: DocumentComment
  isOwn: boolean
  canEdit: boolean
  canDelete: boolean
  onDelete: () => void
}

function CommentItem({
  workspaceId,
  documentId,
  comment,
  isOwn,
  canEdit,
  canDelete,
  onDelete,
}: CommentItemProps) {
  const toast = useToast()
  const edit = useEditComment(workspaceId, documentId)
  const [editing, setEditing] = useState(false)

  return (
    <div className="flex gap-2.5">
      <Avatar
        id={comment.author.id}
        name={comment.author.name}
        email={comment.author.email}
        size="sm"
        className="mt-0.5"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="truncate text-small font-semibold text-ink-strong">
            {displayName(comment.author)}
            {isOwn && <span className="font-normal text-ink-muted"> (you)</span>}
          </span>
          <time dateTime={comment.createdAt} className="text-caption text-ink-faint">
            {formatDateTime(comment.createdAt)}
            {comment.editedAt && ', edited'}
          </time>
        </div>

        {editing ? (
          <CommentComposer
            label="Edit comment"
            submitLabel="Save"
            initialValue={comment.content}
            autoFocus
            onSubmit={async (content) => {
              // Shown at once; put back with a message if the server refuses.
              edit.mutate(
                { comment, content },
                {
                  onError: (error) =>
                    toast.error('Could not save your edit', describeError(error)),
                },
              )
              setEditing(false)
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <p className="text-ui wrap-break-word whitespace-pre-wrap text-ink">{comment.content}</p>
        )}

        {(canEdit || canDelete) && !editing && (
          <div className="flex gap-3">
            {canEdit && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="text-caption font-medium text-ink-muted hover:text-ink-strong"
              >
                Edit
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={onDelete}
                className="text-caption font-medium text-ink-muted hover:text-coral-deep"
              >
                Delete
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
