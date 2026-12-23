import { CheckIcon, PlusIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { DraftAction } from '../chat-store'
import type { AnswerDraft } from '../types'
import { MarkdownView } from './markdown-view'

interface DraftCardProps {
  draft: AnswerDraft
  /** It is still being written. */
  writing: boolean
  /** The button that puts it into the document, e.g. "Insert"; none if it can't go in. */
  insertLabel?: string
  onUse: (action: DraftAction) => void
}

/**
 * Text the assistant wrote for a document. While it is shown there, the chat only says so; else it
 * is here, apart from what the assistant says.
 */
export function DraftCard({ draft, writing, insertLabel, onUse }: DraftCardProps) {
  if (draft.inDocument) {
    return (
      <div className="flex flex-col gap-2 rounded-card p-3 ring-1 ring-line ring-inset">
        <p className="flex items-center gap-2 text-small font-medium text-ink-strong" aria-live="polite">
          {writing && <Spinner className="size-3.5" />}
          {writing ? 'Writing in your document…' : 'Written in your document'}
        </p>
        {!writing && (
          <p className="text-caption text-ink-muted">Only you see it until you keep it.</p>
        )}
        <div className="flex flex-wrap gap-1.5">
          {!writing && (
            <>
              <Button size="sm" onClick={() => onUse('keep')}>
                Keep
              </Button>
              <Button size="sm" variant="secondary" onClick={() => onUse('discard')}>
                Discard
              </Button>
            </>
          )}
          <Button size="sm" variant="ghost" onClick={() => onUse('show')}>
            Show in document
          </Button>
        </div>
      </div>
    )
  }

  if (draft.outcome === 'kept') {
    return (
      <p className="flex items-center gap-1.5 text-small text-ink-muted">
        <CheckIcon className="size-3.5 shrink-0" />
        Added to your document
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-2 rounded-card p-3 ring-1 ring-line ring-inset">
      {draft.outcome === 'discarded' && (
        <p className="text-caption text-ink-muted">You discarded this text.</p>
      )}
      {/* Focusable, so the keyboard can scroll it. */}
      <div tabIndex={0} className="max-h-96 overflow-y-auto">
        <MarkdownView source={draft.text} />
      </div>
      {insertLabel && !writing && (
        <Button
          size="sm"
          variant="secondary"
          className="self-start"
          icon={<PlusIcon className="size-3.5" />}
          onClick={() => onUse('insert')}
        >
          {insertLabel}
        </Button>
      )}
    </div>
  )
}
