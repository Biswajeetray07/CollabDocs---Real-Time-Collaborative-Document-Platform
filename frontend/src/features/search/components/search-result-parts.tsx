import type { ReactNode } from 'react'
import { DocumentIcon, FolderIcon } from '@/components/icons'
import { cn } from '@/lib/cn'

/** `text` with every case-insensitive occurrence of `term` marked. */
export function Highlighted({ text, term }: { text: string; term: string }) {
  const parts: ReactNode[] = []
  const lower = text.toLowerCase()
  const needle = term.toLowerCase()
  let from = 0

  if (needle.length > 0) {
    for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, from)) {
      if (at > from) parts.push(text.slice(from, at))
      parts.push(
        <mark key={at} className="rounded-sm bg-amber-wash px-0.5 text-ink-strong">
          {text.slice(at, at + needle.length)}
        </mark>,
      )
      from = at + needle.length
    }
  }
  if (from < text.length) parts.push(text.slice(from))

  return <>{parts}</>
}

/** The coloured square in front of a result: sky for documents, amber for folders. */
export function ResultIcon({
  kind,
  size = 'md',
}: {
  kind: 'document' | 'folder'
  size?: 'sm' | 'md'
}) {
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center rounded-field',
        size === 'md' ? 'mt-0.5 size-7' : 'mt-px size-6',
        kind === 'document' ? 'bg-sky-wash text-sky-deep' : 'bg-amber-wash text-amber-deep',
      )}
    >
      {kind === 'document' ? (
        <DocumentIcon className={size === 'md' ? 'size-4' : 'size-3.5'} />
      ) : (
        <FolderIcon className={size === 'md' ? 'size-4' : 'size-3.5'} />
      )}
    </span>
  )
}
