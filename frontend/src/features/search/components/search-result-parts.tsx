import type { ReactNode } from 'react'
import { FolderIcon } from '@/components/icons'
import { DocumentTypeIcon } from '@/features/documents/components/document-type-icon'
import { cn } from '@/lib/cn'
import type { SearchItem } from '../results'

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

/** The square in front of a result: teal for documents, coral for folders, as in every list. */
export function ResultIcon({ item, size = 'md' }: { item: SearchItem; size?: 'sm' | 'md' }) {
  const iconSize = size === 'md' ? 'size-4' : 'size-3.5'
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center rounded-field',
        size === 'md' ? 'mt-0.5 size-7' : 'mt-px size-6',
        item.kind === 'document' ? 'bg-sky-wash text-sky-deep' : 'bg-brand-wash text-brand-deep',
      )}
    >
      {item.kind === 'document' ? (
        <DocumentTypeIcon type={item.result.type} className={iconSize} />
      ) : (
        <FolderIcon className={iconSize} />
      )}
    </span>
  )
}
