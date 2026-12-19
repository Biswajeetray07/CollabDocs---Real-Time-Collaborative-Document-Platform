import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { useDeleteComment } from '../hooks'
import type { CommentThread, DocumentComment } from '../types'

interface DeleteCommentDialogProps {
  workspaceId: string
  documentId: string
  /** The comment to delete (a conversation's first comment takes its replies along); null: closed. */
  comment: DocumentComment | null
  onClose: () => void
}

/** Asks before deleting a comment, then deletes it (shown at once, put back if refused). */
export function DeleteCommentDialog({
  workspaceId,
  documentId,
  comment,
  onClose,
}: DeleteCommentDialogProps) {
  const remove = useDeleteComment(workspaceId, documentId)
  const toast = useToast()

  function confirm() {
    if (!comment) return
    remove.mutate(comment, {
      onError: (error) => toast.error('Could not delete the comment', describeError(error)),
    })
    onClose()
  }

  const replies = (comment as CommentThread | null)?.replies?.length ?? 0

  return (
    <ConfirmDialog
      open={comment !== null}
      onClose={onClose}
      onConfirm={confirm}
      title={comment?.parentId === null ? 'Delete this conversation?' : 'Delete this reply?'}
      description={
        replies > 0
          ? `Its ${replies} ${replies === 1 ? 'reply is' : 'replies are'} deleted too. This can't be undone.`
          : "This can't be undone."
      }
      confirmLabel="Delete"
      tone="danger"
    />
  )
}
