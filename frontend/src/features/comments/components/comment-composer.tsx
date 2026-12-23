import { useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { describeError } from '@/features/auth/form-errors'
import { cn } from '@/lib/cn'
import { MAX_COMMENT_LENGTH } from '../types'

const MOD =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl'

/** The counter appears this close to the limit. */
const COUNTER_FROM = MAX_COMMENT_LENGTH - 500

interface CommentComposerProps {
  /** Accessible name of the text box. */
  label: string
  placeholder?: string
  submitLabel: string
  /** Editing: the current text (Save stays off until it changes). */
  initialValue?: string
  autoFocus?: boolean
  /** Resolves when saved; a rejection keeps the text and shows why. */
  onSubmit: (content: string) => Promise<unknown>
  /** Shows Cancel (and Esc cancels). */
  onCancel?: () => void
}

/** A comment box: new comments, replies and edits. Ctrl/⌘ + Enter sends. */
export function CommentComposer({
  label,
  placeholder,
  submitLabel,
  initialValue = '',
  autoFocus = false,
  onSubmit,
  onCancel,
}: CommentComposerProps) {
  const [value, setValue] = useState(initialValue)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const trimmed = value.trim()
  // The server counts characters as code points (an emoji is one).
  const length = [...trimmed].length
  const tooLong = length > MAX_COMMENT_LENGTH
  const unchanged = initialValue !== '' && trimmed === initialValue.trim()
  const canSend = length > 0 && !tooLong && !unchanged && !pending

  async function submit() {
    if (!canSend) return
    setPending(true)
    setError(null)
    try {
      await onSubmit(trimmed)
      setValue('')
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setPending(false)
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void submit()
    } else if (event.key === 'Escape' && onCancel) {
      // Only the edit closes, not the panel around it.
      event.stopPropagation()
      onCancel()
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Textarea
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={onKeyDown}
        autoFocus={autoFocus}
        disabled={pending}
        aria-invalid={tooLong || undefined}
      />
      {error && <p className="text-small text-coral-deep">{error}</p>}
      <div className="flex items-center justify-between gap-2">
        <span
          className={cn(
            'text-caption',
            tooLong ? 'font-medium text-coral-deep' : 'text-ink-faint',
          )}
        >
          {length >= COUNTER_FROM ? `${length} / ${MAX_COMMENT_LENGTH}` : `${MOD} + Enter to send`}
        </span>
        <div className="flex items-center gap-1">
          {onCancel && (
            <Button variant="ghost" size="sm" onClick={onCancel} disabled={pending}>
              Cancel
            </Button>
          )}
          <Button size="sm" onClick={() => void submit()} disabled={!canSend} loading={pending}>
            {submitLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}
