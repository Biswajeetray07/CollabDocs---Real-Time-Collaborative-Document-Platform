import { useState } from 'react'
import { factStyles, factValue, stampStyles } from '@/components/ui/band-styles'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Tag } from '@/components/ui/tag'
import { TextButton } from '@/components/ui/text-link'
import { useToast } from '@/components/ui/toast-context'
import type { Tone } from '@/components/ui/tone'
import { cn } from '@/lib/cn'
import { formatShortDate } from '@/lib/format'
import { usePublishAction } from '../hooks'
import type { BlogDetails } from '../types'

function describeStatus({ published, publishRequest }: BlogDetails): {
  label: string
  tone: Tone
  detail: string
} {
  const request =
    publishRequest &&
    `${publishRequest.by ?? 'Deleted account'} asked for publishing on ${formatShortDate(publishRequest.at)}`
  if (published) {
    const since = `${published.by ?? 'Deleted account'} published it on ${formatShortDate(published.updatedAt)}`
    return published.editedSince
      ? {
          label: 'Published, edited since',
          tone: 'amber',
          detail: request ? `${since}. ${request}.` : since,
        }
      : { label: 'Published', tone: 'cyan', detail: since }
  }
  if (request) return { label: 'Waiting to be published', tone: 'sky', detail: request }
  return { label: 'Draft', tone: 'grey', detail: 'Only people in the workspace can read it' }
}

/** Readers see the post as it is now. */
const isUpToDate = ({ published }: BlogDetails) => published !== null && !published.editedSince

/** In the band: whether the post is public, since when, and its link. */
export function PublishStatus({ details }: { details: BlogDetails }) {
  const toast = useToast()
  const path = details.published && `/blog/${details.published.slug}`

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${link}`)
      toast.success('Link copied')
    } catch {
      toast.error("Couldn't copy", 'Open the post and copy its address instead.')
    }
  }

  return (
    <div className={cn(factStyles, 'flex-1 basis-56')}>
      Status
      <p className={factValue}>{describeStatus(details).detail}</p>
      {path && (
        <span className="flex flex-wrap gap-x-4 gap-y-1">
          <a
            href={path}
            target="_blank"
            rel="noopener"
            className="rounded-chip font-medium text-ink-strong underline decoration-sky decoration-[1.5px] underline-offset-4 hover:decoration-sky-deep"
          >
            View post
          </a>
          <TextButton onClick={() => void copyLink(path)}>Copy link</TextButton>
        </span>
      )}
    </div>
  )
}

/** At the end of the band: a stamp once the post is live as it is, a quiet tag until then. */
export function PublishMark({ details }: { details: BlogDetails }) {
  const status = describeStatus(details)
  return isUpToDate(details) ? (
    <p className={cn(stampStyles, 'self-center')}>Published</p>
  ) : (
    <Tag tone={status.tone} className="self-center">
      {status.label}
    </Tag>
  )
}

interface PublishActionsProps {
  workspaceId: string
  documentId: string
  details: BlogDetails
  /** Nothing is written yet, so there is nothing to publish. */
  empty: boolean
  /** Your permission allows editing: asking for publishing. */
  canEdit: boolean
  /** You are a workspace owner or admin: publishing. The server checks it too. */
  canPublish: boolean
}

/** The buttons to publish the post or ask for that (put them in a row of buttons). */
export function PublishActions({
  workspaceId,
  documentId,
  details,
  empty,
  canEdit,
  canPublish,
}: PublishActionsProps) {
  const action = usePublishAction(workspaceId, documentId)
  const toast = useToast()
  const [confirming, setConfirming] = useState<'publish' | 'unpublish' | null>(null)

  const { published, publishRequest } = details
  const upToDate = isUpToDate(details)
  const busy = action.isPending

  function confirm(kind: 'publish' | 'unpublish') {
    action.mutate(kind, {
      onSuccess: () =>
        toast.success(
          kind === 'unpublish' ? 'Post unpublished' : published ? 'Post updated' : 'Post published',
        ),
      onSettled: () => setConfirming(null),
    })
  }

  return (
    <>
      {canPublish && published && (
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => setConfirming('unpublish')}
        >
          Unpublish
        </Button>
      )}
      {canEdit && publishRequest && (
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => action.mutate('withdrawRequest')}
        >
          Withdraw request
        </Button>
      )}
      {canEdit && !canPublish && !publishRequest && !upToDate && (
        <Button
          variant="secondary"
          size="sm"
          disabled={busy || empty}
          onClick={() =>
            action.mutate('requestPublish', {
              onSuccess: () =>
                toast.success('Request sent', 'Workspace owners and admins can publish it.'),
            })
          }
        >
          {published ? 'Ask to update' : 'Ask to publish'}
        </Button>
      )}
      {canPublish && !upToDate && (
        <Button size="sm" disabled={busy || empty} onClick={() => setConfirming('publish')}>
          {published ? 'Update' : 'Publish'}
        </Button>
      )}

      <ConfirmDialog
        open={confirming === 'publish'}
        onClose={() => setConfirming(null)}
        onConfirm={() => confirm('publish')}
        title={published ? 'Update the public post?' : 'Publish this post?'}
        description={
          published
            ? 'Readers see the post as it is now, at the same link.'
            : "Anyone with the link can read it, without an account: the title, summary, tags, text and author's name. Comments and versions stay private. Later edits are not public until you update it."
        }
        confirmLabel={published ? 'Update' : 'Publish'}
        pending={busy}
      />

      <ConfirmDialog
        open={confirming === 'unpublish'}
        onClose={() => setConfirming(null)}
        onConfirm={() => confirm('unpublish')}
        title="Unpublish this post?"
        description="Its link stops working for readers at once. The post stays here, and gets the same link if you publish it again."
        confirmLabel="Unpublish"
        tone="danger"
        pending={busy}
      />
    </>
  )
}
