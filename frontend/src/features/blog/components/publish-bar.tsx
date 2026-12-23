import { useState } from 'react'
import { LinkIcon, OpenLinkIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { buttonStyles } from '@/components/ui/button-styles'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Tag } from '@/components/ui/tag'
import { useToast } from '@/components/ui/toast-context'
import type { Tone } from '@/components/ui/tone'
import { formatShortDate } from '@/lib/format'
import { usePublishAction } from '../hooks'
import type { BlogDetails } from '../types'

interface PublishBarProps {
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
          detail: request ? `${since} · ${request}` : since,
        }
      : { label: 'Published', tone: 'cyan', detail: since }
  }
  if (request) return { label: 'Waiting to be published', tone: 'sky', detail: request }
  return { label: 'Draft', tone: 'grey', detail: 'Only people in the workspace can read it' }
}

/** Whether the post is public, its link, and the buttons to publish it or ask for that. */
export function PublishBar({
  workspaceId,
  documentId,
  details,
  empty,
  canEdit,
  canPublish,
}: PublishBarProps) {
  const action = usePublishAction(workspaceId, documentId)
  const toast = useToast()
  const [confirming, setConfirming] = useState<'publish' | 'unpublish' | null>(null)

  const { published, publishRequest } = details
  const status = describeStatus(details)
  const upToDate = published !== null && !published.editedSince
  const busy = action.isPending
  const path = published && `/blog/${published.slug}`

  function confirm(kind: 'publish' | 'unpublish') {
    action.mutate(kind, {
      onSuccess: () =>
        toast.success(
          kind === 'unpublish' ? 'Post unpublished' : published ? 'Post updated' : 'Post published',
        ),
      onSettled: () => setConfirming(null),
    })
  }

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${link}`)
      toast.success('Link copied')
    } catch {
      toast.error("Couldn't copy", 'Open the post and copy its address instead.')
    }
  }

  return (
    <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-soft pb-3">
      <Tag tone={status.tone} dot>
        {status.label}
      </Tag>
      <p className="min-w-0 flex-1 text-small text-ink-muted">{status.detail}</p>
      <div className="flex flex-wrap items-center gap-1">
        {path && (
          <>
            <a
              href={path}
              target="_blank"
              rel="noopener"
              className={buttonStyles({ variant: 'ghost', size: 'sm' })}
            >
              <OpenLinkIcon className="size-4" />
              View post
            </a>
            <Button
              variant="ghost"
              size="sm"
              icon={<LinkIcon className="size-4" />}
              onClick={() => void copyLink(path)}
            >
              Copy link
            </Button>
          </>
        )}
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
      </div>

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
    </div>
  )
}
