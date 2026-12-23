import { useState } from 'react'
import { cn } from '@/lib/cn'

interface BoardTextEditorProps {
  label: string
  value: string
  maxLength: number
  /** Enter starts a new line instead of finishing. */
  multiline?: boolean
  onChange: (value: string) => void
  onDone: () => void
  className?: string
}

/**
 * Text being typed on the board. It keeps its own copy of the text (the board redraws a
 * moment later, which would make the cursor jump) and shares every change at once.
 */
export function BoardTextEditor({
  label,
  value,
  maxLength,
  multiline = false,
  onChange,
  onDone,
  className,
}: BoardTextEditorProps) {
  const [text, setText] = useState(value)
  return (
    <textarea
      aria-label={label}
      autoFocus
      rows={1}
      maxLength={maxLength}
      placeholder={label}
      value={text}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        const next = multiline ? event.target.value : event.target.value.replace(/\n/g, ' ')
        setText(next)
        onChange(next)
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key !== 'Escape' && (event.key !== 'Enter' || multiline)) return
        event.preventDefault()
        event.stopPropagation()
        onDone()
      }}
      onBlur={onDone}
      className={cn(
        'nodrag nopan nowheel field-sizing-content resize-none bg-transparent placeholder:text-current placeholder:opacity-50 focus:outline-none',
        className,
      )}
    />
  )
}
