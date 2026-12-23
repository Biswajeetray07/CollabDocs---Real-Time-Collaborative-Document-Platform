import { useState } from 'react'
import { CloseIcon } from '@/components/icons'

interface TagsFieldProps {
  label: string
  /** What one is called, e.g. "tag". */
  itemName: string
  tags: string[]
  max: number
  maxLength: number
  canEdit: boolean
  onChange: (tags: string[]) => void
}

/** A short list of words: typed with Enter or a comma, removed one at a time. */
export function TagsField({
  label,
  itemName,
  tags,
  max,
  maxLength,
  canEdit,
  onChange,
}: TagsFieldProps) {
  const [text, setText] = useState('')

  if (!canEdit && tags.length === 0) return null

  /** Adds what was typed ("react, css"), without repeats and up to the limit. */
  function add(typed: string) {
    const next = [...tags]
    for (const part of typed.split(',')) {
      const tag = part.replace(/^[\s#]+/, '').replace(/\s+/g, ' ').slice(0, maxLength).trim()
      const known = next.some((other) => other.toLowerCase() === tag.toLowerCase())
      if (tag && !known && next.length < max) next.push(tag)
    }
    setText('')
    if (next.length > tags.length) onChange(next)
  }

  function remove(tag: string) {
    onChange(tags.filter((other) => other !== tag))
  }

  return (
    <div className="flex min-h-7 flex-wrap items-center gap-1.5">
      <span className="mr-1 text-small font-medium text-ink-muted">{label}</span>
      {tags.map((tag) => (
        <span
          key={tag}
          // White with an edge: it shows on the desk and on paper alike.
          className="inline-flex h-6 max-w-full items-center gap-1 rounded-full bg-canvas px-2.5 text-caption font-medium text-ink ring-1 ring-line ring-inset"
        >
          <span className="truncate">{tag}</span>
          {canEdit && (
            <button
              type="button"
              aria-label={`Remove ${itemName} ${tag}`}
              onClick={() => remove(tag)}
              className="-mr-1 rounded-full p-0.5 hover:text-ink-strong"
            >
              <CloseIcon className="size-3" />
            </button>
          )}
        </span>
      ))}
      {canEdit && tags.length < max && (
        <input
          aria-label={`Add a ${itemName}`}
          value={text}
          placeholder={
            tags.length === 0 ? `Add up to ${max}, with Enter or a comma` : `Add a ${itemName}`
          }
          onChange={(event) => {
            const { value } = event.target
            if (value.includes(',')) add(value)
            else setText(value)
          }}
          onKeyDown={(event) => {
            const last = tags.at(-1)
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              add(text)
            } else if (event.key === 'Backspace' && !event.repeat && !text && last !== undefined) {
              // Not while it is held down: clearing what you typed must not go on into the tags.
              remove(last)
            }
          }}
          onBlur={() => add(text)}
          className="h-6 min-w-40 flex-1 bg-transparent text-small text-ink-strong placeholder:text-ink-faint focus-visible:outline-none"
        />
      )}
    </div>
  )
}
