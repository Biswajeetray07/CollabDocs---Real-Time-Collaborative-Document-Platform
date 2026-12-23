import { useState } from 'react'
import { cn } from '@/lib/cn'
import { Input } from './input'

interface SavedFieldProps {
  label: string
  /** Shown while it is empty. */
  example: string
  value: string
  maxLength: number
  canEdit: boolean
  /** Resolves once saved; rejects (after telling you why) if it was not. */
  onSave: (value: string) => Promise<unknown>
  type?: 'text' | 'email' | 'tel'
  className?: string
}

/** A field of its own, without a form: saved when you leave it or press Enter. */
export function SavedField({
  label,
  example,
  value,
  maxLength,
  canEdit,
  onSave,
  type,
  className,
}: SavedFieldProps) {
  // What is being typed. Kept until it is saved, so a failed save loses nothing.
  const [draft, setDraft] = useState<string | null>(null)

  function save() {
    if (draft === null) return
    const next = draft.trim()
    if (next === value) {
      setDraft(null)
      return
    }
    onSave(next).then(
      // Unless more was typed meanwhile.
      () => setDraft((current) => (current === draft ? null : current)),
      () => {},
    )
  }

  return (
    <label className={cn('flex flex-col gap-1 text-small font-medium text-ink-muted', className)}>
      {label}
      {canEdit ? (
        <Input
          type={type}
          value={draft ?? value}
          maxLength={maxLength}
          placeholder={example}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
          }}
          onBlur={save}
        />
      ) : (
        <span className="text-ui font-normal text-ink-strong">{value || 'Not set'}</span>
      )}
    </label>
  )
}
