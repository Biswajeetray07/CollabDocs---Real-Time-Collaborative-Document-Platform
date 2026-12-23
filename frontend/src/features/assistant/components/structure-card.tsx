import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { useRenameDocument } from '@/features/documents/hooks'
import type { PaperChanges } from '@/features/paper/api'
import { paperFormats } from '@/features/paper/formats'
import { useUpdatePaper } from '@/features/paper/hooks'
import { cn } from '@/lib/cn'
import { applyChanges, canWriteTo, type EditResult } from '../editor-bridge'
import type { AnswerStructure } from '../types'

const problems: Record<Exclude<EditResult, 'done'> | 'partly', [string, string]> = {
  closed: ['Open the paper first', 'The structure goes into the paper it was made for.'],
  'read-only': ["You can't edit this paper", 'Ask someone who can to apply it.'],
  changed: ['The text has changed', 'Ask again to structure it as it is now.'],
  'topic-gone': ['The text has changed', 'Ask again to structure it as it is now.'],
  partly: ['Applied, except where the text has changed', 'Ask again to structure the rest.'],
}

const indents = ['', 'pl-4', 'pl-8']

interface StructureCardProps {
  workspaceId: string
  documentId: string
  structure: AnswerStructure
}

/** The structure found in a paper's text, to check before it is applied. */
export function StructureCard({ workspaceId, documentId, structure }: StructureCardProps) {
  const toast = useToast()
  const update = useUpdatePaper(workspaceId, documentId)
  const rename = useRenameDocument(workspaceId)
  const [applying, setApplying] = useState(false)
  const [applied, setApplied] = useState(false)
  const { title, authors, keywords, format, changes, outline, takenOut, toCheck } = structure

  const details: PaperChanges = {
    ...(format && { format }),
    ...(authors.length > 0 && { authors }),
    ...(keywords.length > 0 && { keywords }),
  }
  const hasDetails = Object.keys(details).length > 0
  const hasNothing = changes.length === 0 && !hasDetails && !title

  /** The details first: they leave the text only once they are saved. */
  async function saveDetails(): Promise<boolean> {
    try {
      if (hasDetails) await update.mutateAsync(details)
    } catch {
      return false // It has told you why.
    }
    try {
      if (title) await rename.mutateAsync({ documentId, name: title })
    } catch (error) {
      toast.error("Couldn't change the title", describeError(error))
      return false
    }
    return true
  }

  async function apply() {
    const open = canWriteTo(documentId)
    if (open !== 'done') {
      toast.error(...problems[open])
      return
    }
    setApplying(true)
    const saved = await saveDetails()
    setApplying(false)
    if (!saved) return
    const result = applyChanges(documentId, structure)
    if (result === 'done') toast.success('Structure applied', 'Ctrl+Z in the text undoes it.')
    else toast.error(...problems[result])
    if (result === 'done' || result === 'partly') setApplied(true)
  }

  if (hasNothing) {
    return <p className="text-small text-ink-muted">The text already has this structure.</p>
  }

  return (
    <section
      aria-label="Structure of the paper"
      className="flex flex-col overflow-hidden rounded-card ring-1 ring-line ring-inset"
    >
      {/* Focusable, so the keyboard can scroll it. */}
      <div tabIndex={0} className="flex max-h-96 flex-col gap-3 overflow-y-auto p-3">
        {title && <Row label="Title">{title}</Row>}
        {authors.length > 0 && (
          <Row label="Authors">
            {authors.map(({ name, affiliation, email }, index) => (
              <span key={index} className="block">
                {name}
                <span className="text-caption text-ink-muted">
                  {[affiliation, email].filter(Boolean).map((text) => `, ${text}`)}
                </span>
              </span>
            ))}
          </Row>
        )}
        {keywords.length > 0 && <Row label="Keywords">{keywords.join(', ')}</Row>}
        {format && <Row label="Format">{paperFormats[format].label}</Row>}
        {outline.length > 0 && (
          <Row label="Sections">
            {outline.map(({ text, level, isNew }, index) => (
              <span key={index} className={cn('block', indents[level - 1])}>
                {text}
                {isNew && <span className="text-caption font-medium text-sky-deep"> (added)</span>}
              </span>
            ))}
          </Row>
        )}
        {toCheck.length > 0 && (
          <Row label="Broken by copying, please repair">
            {toCheck.map((text, index) => (
              <span key={index} className="line-clamp-2 text-caption text-amber-deep">
                {text}
              </span>
            ))}
          </Row>
        )}
        {takenOut.length > 0 && (
          <details>
            <summary className="cursor-pointer text-caption font-medium text-ink-muted">
              Taken out of the text ({takenOut.length})
            </summary>
            <ul className="mt-1 flex flex-col gap-1 text-caption wrap-anywhere text-ink-muted">
              {takenOut.map((text, index) => (
                <li key={index}>{text}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
      <div className="flex flex-col items-start gap-1.5 border-t border-line-soft p-3">
        {(hasDetails || title) && (
          <p className="text-caption text-ink-muted">
            {listOf([
              [Boolean(title), 'title'],
              [authors.length > 0, 'authors'],
              [keywords.length > 0, 'keywords'],
              [Boolean(format), 'format'],
            ])}{' '}
            above will replace what the paper has now.
          </p>
        )}
        <Button
          size="sm"
          variant={applied ? 'secondary' : 'primary'}
          disabled={applying}
          onClick={() => void apply()}
        >
          {applied ? 'Apply again' : 'Apply'}
        </Button>
      </div>
    </section>
  )
}

/** "The title, authors and format" */
function listOf(parts: [boolean, string][]): string {
  const names = parts.filter(([isThere]) => isThere).map(([, name]) => name)
  const last = names.pop()
  return `The ${names.length > 0 ? `${names.join(', ')} and ` : ''}${last}`
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <h4 className="text-caption font-medium text-ink-muted">{label}</h4>
      <div className="text-small wrap-anywhere text-ink-strong">{children}</div>
    </div>
  )
}
