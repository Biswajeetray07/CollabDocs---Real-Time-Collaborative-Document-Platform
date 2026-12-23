import { useState } from 'react'
import { CheckIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { useUpdateBlog } from '@/features/blog/hooks'
import { useRenameDocument } from '@/features/documents/hooks'
import type { PostDetailsProposal } from '../types'

interface PostDetailsCardProps {
  workspaceId: string
  documentId: string
  details: PostDetailsProposal
}

/** Titles, a summary and tags suggested for a blog post. Nothing changes until you press "Use". */
export function PostDetailsCard({ workspaceId, documentId, details }: PostDetailsCardProps) {
  const toast = useToast()
  const rename = useRenameDocument(workspaceId)
  const updateBlog = useUpdateBlog(workspaceId, documentId)
  const [usedTitle, setUsedTitle] = useState<string | null>(null)
  const [usedSummary, setUsedSummary] = useState(false)
  const [usedTags, setUsedTags] = useState(false)
  const { titles, summary, tags } = details

  return (
    <div className="flex flex-col gap-3 rounded-card p-3 ring-1 ring-line ring-inset">
      {titles.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h4 className="text-caption font-medium text-ink-muted">Titles</h4>
          <ul className="flex flex-col gap-1.5">
            {titles.map((title) => (
              <li key={title} className="flex items-start justify-between gap-2">
                <span className="min-w-0 pt-1 text-small text-ink-strong">{title}</span>
                <UseButton
                  what={`the title “${title}”`}
                  used={usedTitle === title}
                  busy={rename.isPending}
                  onUse={() =>
                    rename.mutate(
                      { documentId, name: title },
                      {
                        onSuccess: () => setUsedTitle(title),
                        onError: (error) => toast.error("Couldn't change the title", describeError(error)),
                      },
                    )
                  }
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {summary && (
        <section className="flex flex-col gap-1.5">
          <h4 className="text-caption font-medium text-ink-muted">Summary</h4>
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 pt-1 text-small text-ink-strong">{summary}</p>
            <UseButton
              what="this summary"
              used={usedSummary}
              busy={updateBlog.isPending}
              onUse={() => updateBlog.mutate({ summary }, { onSuccess: () => setUsedSummary(true) })}
            />
          </div>
        </section>
      )}

      {tags.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h4 className="text-caption font-medium text-ink-muted">Tags</h4>
          <div className="flex items-start justify-between gap-2">
            <ul className="flex min-w-0 flex-wrap gap-1 pt-1">
              {tags.map((tag) => (
                <li
                  key={tag}
                  className="rounded-chip bg-sky-wash px-2 py-0.5 text-caption font-medium text-sky-deep"
                >
                  {tag}
                </li>
              ))}
            </ul>
            <UseButton
              what="these tags"
              used={usedTags}
              busy={updateBlog.isPending}
              onUse={() => updateBlog.mutate({ tags }, { onSuccess: () => setUsedTags(true) })}
            />
          </div>
        </section>
      )}
    </div>
  )
}

interface UseButtonProps {
  /** For screen readers, e.g. "these tags". */
  what: string
  used: boolean
  busy: boolean
  onUse: () => void
}

/** Can be pressed again: the post may have been changed since. */
function UseButton({ what, used, busy, onUse }: UseButtonProps) {
  return (
    <Button
      size="sm"
      variant="secondary"
      className="shrink-0"
      aria-label={used ? `Used ${what}. Use again` : `Use ${what}`}
      icon={used ? <CheckIcon className="size-3.5" /> : undefined}
      disabled={busy}
      onClick={onUse}
    >
      {used ? 'Used' : 'Use'}
    </Button>
  )
}
