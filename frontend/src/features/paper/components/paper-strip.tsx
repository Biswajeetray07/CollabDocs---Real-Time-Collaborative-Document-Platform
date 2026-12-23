import { useState } from 'react'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { useEditorState, type Editor } from '@tiptap/react'
import { AlertIcon, InfoIcon } from '@/components/icons'
import { bandRow, factControl, factStyles, factValue } from '@/components/ui/band-styles'
import { Button } from '@/components/ui/button'
import { QueryError } from '@/components/ui/query-error'
import { SavedField } from '@/components/ui/saved-field'
import { TagsField } from '@/components/ui/tags-field'
import { TextButton } from '@/components/ui/text-link'
import { countWords } from '@/features/blog/post-length'
import { cn } from '@/lib/cn'
import { checkPaper, type PaperIssue } from '../check-paper'
import { citedIn } from '../citations'
import { paperFormats } from '../formats'
import { useUpdatePaper, type usePaperDetails } from '../hooks'
import { isReferencesTitle } from '../paper-parts'
import {
  MAX_COURSE_FIELD_LENGTH,
  MAX_KEYWORD_LENGTH,
  MAX_KEYWORDS,
  type PaperFormat,
  type PaperSource,
} from '../types'
import { AuthorsDialog } from './authors-dialog'
import { CheckDialog } from './check-dialog'
import { SourcesDialog } from './sources-dialog'

interface PaperStripProps {
  workspaceId: string
  documentId: string
  /** The paper's title. */
  name: string
  /** The paper's details, loaded by the editor (which numbers the sections by the format). */
  query: ReturnType<typeof usePaperDetails>
  editor: Editor
  canEdit: boolean
  /** The pages are shown in place of the text. */
  showsPages: boolean
}

const COURSE_FIELDS = [
  { field: 'course', label: 'Course', example: 'CS 101: Databases' },
  { field: 'instructor', label: 'Teacher', example: 'Dr. Meera Nair' },
  { field: 'dueDate', label: 'Date', example: '12 March 2027' },
] as const

/** Words under the "Abstract" heading, up to the next one; null without that heading. */
function countAbstractWords(doc: ProseMirrorNode): number | null {
  let words: number | null = null
  let inside = false
  doc.forEach((node) => {
    if (node.type.name === 'heading') {
      inside = words === null && node.textContent.trim().toLowerCase() === 'abstract'
      if (inside) words = 0
    } else if (inside) {
      words = (words ?? 0) + countWords(node)
    }
  })
  return words
}

function hasReferencesHeading(doc: ProseMirrorNode): boolean {
  return doc.children.some(
    (node) => node.type.name === 'heading' && isReferencesTitle(node.textContent),
  )
}

/** What the citations need from the author, if anything. */
function sourceWarnings(sources: PaperSource[], cited: string[], hasHeading: boolean): string[] {
  const known = new Set(sources.map(({ id }) => id))
  const lost = cited.filter((id) => !known.has(id)).length
  const uncited = sources.filter(({ id }) => !cited.includes(id)).length
  return [
    ...(lost > 0 ? ['The text cites a deleted source: look for the question mark'] : []),
    ...(cited.length > 0 && !hasHeading
      ? ['Add a heading called “References” where the list should go']
      : []),
    ...(uncited > 0
      ? [
          uncited === 1
            ? '1 source is not cited, so it is not in the list of references'
            : `${uncited} sources are not cited, so they are not in the list of references`,
        ]
      : []),
  ]
}

/** Above a research paper's text: its format, authors, keywords and sources, and its length. */
export function PaperStrip({
  workspaceId,
  documentId,
  name,
  query,
  editor,
  canEdit,
  showsPages,
}: PaperStripProps) {
  const update = useUpdatePaper(workspaceId, documentId)
  const [issues, setIssues] = useState<PaperIssue[] | null>(null)
  const [editingAuthors, setEditingAuthors] = useState(false)
  const [showingSources, setShowingSources] = useState(false)
  const { words, abstractWords, cited, hasHeading } = useEditorState({
    editor,
    selector: ({ editor }) => ({
      words: countWords(editor.state.doc),
      abstractWords: countAbstractWords(editor.state.doc),
      cited: citedIn(editor.state.doc),
      hasHeading: hasReferencesHeading(editor.state.doc),
    }),
  })

  const details = query.data
  if (!details) {
    if (query.isError) {
      return (
        <QueryError
          what="the paper's format and authors"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      )
    }
    // About as tall as what comes here, so the text below doesn't jump when it arrives.
    return <div aria-hidden="true" className="h-40" />
  }

  const rules = paperFormats[details.format]
  const tooLong =
    abstractWords !== null && rules.abstractLimit !== null && abstractWords > rules.abstractLimit
  const warnings = sourceWarnings(details.sources, cited, hasHeading)

  return (
    // An open band between the title and the sheet, like every type's.
    <section aria-label="Paper details" className="flex flex-col gap-3">
      <div className={bandRow}>
        <label className={factStyles}>
          Format
          {canEdit ? (
            <select
              value={details.format}
              title={rules.usedFor}
              onChange={(event) => update.mutate({ format: event.target.value as PaperFormat })}
              className={cn(factControl, 'pr-8 pl-2.5')}
            >
              {Object.entries(paperFormats).map(([format, { label }]) => (
                <option key={format} value={format}>
                  {label}
                </option>
              ))}
            </select>
          ) : (
            <span className={factValue}>{rules.label}</span>
          )}
          <span className="max-w-52 font-normal text-ink-faint">{rules.usedFor}</span>
        </label>

        <div className={cn(factStyles, 'flex-1 basis-56')}>
          Authors
          <p className={cn(factValue, 'flex-wrap')}>
            {details.authors.length === 0 ? (
              <span className="text-ink-muted">None yet</span>
            ) : (
              details.authors.map(({ name, affiliation }, index) => (
                  <span key={index} className="whitespace-pre-wrap">
                    {index > 0 && ', '}
                    {name}
                    {affiliation && <span className="text-ink-muted"> ({affiliation})</span>}
                  </span>
              ))
            )}
          </p>
          {canEdit && (
            <TextButton className="self-start" onClick={() => setEditingAuthors(true)}>
              {details.authors.length === 0 ? 'Add authors' : 'Edit authors'}
            </TextButton>
          )}
        </div>

        <div className={factStyles}>
          Sources
          <p className={factValue}>
            {details.sources.length || <span className="text-ink-muted">None yet</span>}
          </p>
          {(canEdit || details.sources.length > 0) && (
            <TextButton className="self-start" onClick={() => setShowingSources(true)}>
              {canEdit ? 'Edit sources' : 'View sources'}
            </TextButton>
          )}
        </div>

        <div className={factStyles}>
          Length
          <p className={factValue}>
            {words === 1 ? '1 word' : `${words.toLocaleString()} words`}
          </p>
          {abstractWords !== null && rules.abstractLimit !== null && (
            <span className={tooLong ? 'text-amber-deep' : 'font-normal'}>
              Abstract {abstractWords} of {rules.abstractLimit} words
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <TagsField
            label={rules.keywords}
            itemName="keyword"
            tags={details.keywords}
            max={MAX_KEYWORDS}
            maxLength={MAX_KEYWORD_LENGTH}
            canEdit={canEdit}
            onChange={(keywords) => update.mutate({ keywords })}
          />
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setIssues(checkPaper(editor.getJSON(), name, details))}
        >
          Check paper
        </Button>
      </div>

      {rules.hasCourse && (canEdit || details.instructor || details.course || details.dueDate) && (
        <div className="grid gap-3 sm:grid-cols-3">
          {COURSE_FIELDS.map(({ field, label, example }) => (
            <SavedField
              key={field}
              label={label}
              example={example}
              value={details[field]}
              maxLength={MAX_COURSE_FIELD_LENGTH}
              canEdit={canEdit}
              onSave={(value) => update.mutateAsync({ [field]: value })}
            />
          ))}
        </div>
      )}

      {/* What needs a look, one line each. */}
      {(warnings.length > 0 || tooLong) && (
        <ul className="flex flex-col gap-1 text-small font-medium text-amber-deep">
          {tooLong && (
            <li className="flex items-start gap-2">
              <AlertIcon className="mt-0.5 size-4 shrink-0" />
              The abstract is longer than usual for {rules.label}
            </li>
          )}
          {warnings.map((warning) => (
            <li key={warning} className="flex items-start gap-2">
              <AlertIcon className="mt-0.5 size-4 shrink-0" />
              {warning}
            </li>
          ))}
        </ul>
      )}
      {abstractWords !== null && rules.abstractLimit === null && (
        <p className="flex items-start gap-2 text-small text-ink-muted">
          <InfoIcon className="mt-0.5 size-4 shrink-0" />
          {rules.label} papers have no abstract or keywords: the pages leave them out
        </p>
      )}

      <CheckDialog
        title={`Check for ${rules.label}`}
        issues={issues}
        onClose={() => setIssues(null)}
        editor={editor}
        canShow={!showsPages}
      />

      <AuthorsDialog
        open={editingAuthors}
        onClose={() => setEditingAuthors(false)}
        authors={details.authors}
        onSave={(authors) => update.mutateAsync({ authors })}
      />
      <SourcesDialog
        open={showingSources}
        onClose={() => setShowingSources(false)}
        workspaceId={workspaceId}
        documentId={documentId}
        details={details}
        cited={cited}
        canEdit={canEdit}
      />
    </section>
  )
}
