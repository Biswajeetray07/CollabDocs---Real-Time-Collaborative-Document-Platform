import { useState } from 'react'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { useEditorState, type Editor } from '@tiptap/react'
import { Button } from '@/components/ui/button'
import { QueryError } from '@/components/ui/query-error'
import { SavedField } from '@/components/ui/saved-field'
import { TagsField } from '@/components/ui/tags-field'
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
    ...(uncited > 0 ? [`${uncited} not cited, so not in the list of references`] : []),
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
    return <div aria-hidden="true" className="h-55 rounded-card border border-line-soft bg-canvas" />
  }

  const rules = paperFormats[details.format]
  const tooLong =
    abstractWords !== null && rules.abstractLimit !== null && abstractWords > rules.abstractLimit
  const warnings = sourceWarnings(details.sources, cited, hasHeading)

  return (
    <section
      aria-label="Paper details"
      className="flex flex-col gap-3 rounded-card border border-line-soft bg-canvas px-4 py-3"
    >
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
        <label className="flex items-center gap-2 text-small text-ink-muted">
          Format
          {canEdit ? (
            <select
              value={details.format}
              onChange={(event) => update.mutate({ format: event.target.value as PaperFormat })}
              className="h-8 rounded-field bg-canvas pr-8 pl-2.5 text-small text-ink-strong ring-1 ring-line ring-inset hover:ring-line-strong focus-visible:ring-sky"
            >
              {Object.entries(paperFormats).map(([format, { label }]) => (
                <option key={format} value={format}>
                  {label}
                </option>
              ))}
            </select>
          ) : (
            <span className="font-medium text-ink-strong">{rules.label}</span>
          )}
        </label>
        <p className="text-small text-ink-faint">{rules.usedFor}</p>
      </div>

      <div className="flex min-h-8 items-start justify-between gap-3">
        <p className="min-w-0 pt-1 text-small text-ink-muted">
          <span className="mr-2">Authors</span>
          {details.authors.length === 0
            ? 'None yet'
            : details.authors.map(({ name, affiliation }, index) => (
                <span key={index}>
                  {index > 0 && ', '}
                  <span className="font-medium text-ink-strong">{name}</span>
                  {affiliation && ` (${affiliation})`}
                </span>
              ))}
        </p>
        {canEdit && (
          <Button variant="secondary" size="sm" onClick={() => setEditingAuthors(true)}>
            {details.authors.length === 0 ? 'Add authors' : 'Edit authors'}
          </Button>
        )}
      </div>

      <TagsField
        label={rules.keywords}
        itemName="keyword"
        tags={details.keywords}
        max={MAX_KEYWORDS}
        maxLength={MAX_KEYWORD_LENGTH}
        canEdit={canEdit}
        onChange={(keywords) => update.mutate({ keywords })}
      />

      <div className="flex min-h-8 items-start justify-between gap-3">
        <p className="min-w-0 pt-1 text-small text-ink-muted">
          <span className="mr-2">Sources</span>
          <span className="font-medium text-ink-strong">{details.sources.length || 'None yet'}</span>
          {warnings.map((warning) => (
            <span key={warning} className="text-amber-deep">
              {` · ${warning}`}
            </span>
          ))}
        </p>
        {(canEdit || details.sources.length > 0) && (
          <Button variant="secondary" size="sm" onClick={() => setShowingSources(true)}>
            {canEdit ? 'Edit sources' : 'View sources'}
          </Button>
        )}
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

      <div className="flex items-start justify-between gap-3 border-t border-line-soft pt-3">
        <p className="min-w-0 pt-1 text-small text-ink-muted">
          {words === 1 ? '1 word' : `${words.toLocaleString()} words`}
          {abstractWords !== null &&
            (rules.abstractLimit === null ? (
              ` · ${rules.label} papers have no abstract or keywords: the pages leave them out`
            ) : (
              <span className={cn(tooLong && 'font-medium text-amber-deep')}>
                {` · Abstract ${abstractWords} of ${rules.abstractLimit} words`}
                {tooLong && ', longer than usual'}
              </span>
            ))}
        </p>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setIssues(checkPaper(editor.getJSON(), name, details))}
        >
          Check paper
        </Button>
      </div>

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
