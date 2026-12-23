import { useId, useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { TextField, Textarea } from '@/components/ui/input'
import { Notice } from '@/components/ui/notice'
import { describeError } from '@/features/auth/form-errors'
import { paperApi } from '../api'
import { useSourceChanges } from '../hooks'
import { referenceText } from '../references'
import {
  MAX_SOURCE_AUTHOR_LENGTH,
  MAX_SOURCE_AUTHORS,
  SOURCE_LIMITS,
  type PaperFormat,
  type PaperSource,
  type SourceInput,
  type SourceType,
} from '../types'

const TYPES: Record<SourceType, string> = {
  ARTICLE: 'Journal article',
  CONFERENCE: 'Conference paper or chapter',
  BOOK: 'Book',
  WEBSITE: 'Web page',
}

type ExtraField = 'container' | 'volume' | 'issue' | 'pages' | 'publisher' | 'edition'

/** What each type has beside the fields they share: the field, its label and an example. */
const EXTRA_FIELDS: Record<SourceType, [ExtraField, string, string][]> = {
  ARTICLE: [
    ['container', 'Journal', 'Nature'],
    ['volume', 'Volume', '521'],
    ['issue', 'Issue', '7553'],
    ['pages', 'Pages', '436-444'],
  ],
  CONFERENCE: [
    ['container', 'Proceedings or book', 'Proceedings of CVPR 2016'],
    ['publisher', 'Publisher', 'IEEE'],
    ['volume', 'Volume', ''],
    ['pages', 'Pages', '770-778'],
  ],
  BOOK: [
    ['publisher', 'Publisher', 'MIT Press'],
    ['edition', 'Edition', '2'],
  ],
  WEBSITE: [['container', 'Website', 'MDN Web Docs']],
}

const EMPTY: SourceInput = {
  type: 'ARTICLE',
  title: '',
  authors: [],
  year: '',
  container: '',
  volume: '',
  issue: '',
  pages: '',
  publisher: '',
  edition: '',
  doi: '',
  url: '',
  accessed: '',
}

const authorsIn = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

/** Only what this type has, without spaces around it. */
function cleaned(source: SourceInput, authors: string[]): SourceInput {
  const extra = new Set<string>(EXTRA_FIELDS[source.type].map(([field]) => field))
  const keep = (field: ExtraField) => (extra.has(field) ? source[field].trim() : '')
  return {
    type: source.type,
    title: source.title.trim(),
    authors,
    year: source.year.trim(),
    container: keep('container'),
    volume: keep('volume'),
    issue: keep('issue'),
    pages: keep('pages'),
    publisher: keep('publisher'),
    edition: keep('edition'),
    doi: source.doi.trim(),
    url: source.url.trim(),
    accessed: source.type === 'WEBSITE' ? source.accessed : '',
  }
}

interface SourceFormProps {
  workspaceId: string
  documentId: string
  format: PaperFormat
  /** The source to change; none to add one. */
  source?: PaperSource
  onSaved: (id: string) => void
  onCancel: () => void
}

/** Adds or changes a source: from its DOI, by hand, or both. */
export function SourceForm({
  workspaceId,
  documentId,
  format,
  source,
  onSaved,
  onCancel,
}: SourceFormProps) {
  const id = useId()
  const [fields, setFields] = useState<SourceInput>(source ?? EMPTY)
  const [authorsText, setAuthorsText] = useState((source?.authors ?? []).join('\n'))
  const [authorsError, setAuthorsError] = useState<string>()
  const { save } = useSourceChanges(workspaceId, documentId)
  const lookUp = useMutation({
    mutationFn: (doi: string) => paperApi.lookUpDoi(workspaceId, documentId, doi),
    onSuccess: (found) => {
      setFields(found)
      setAuthorsText(found.authors.join('\n'))
      setAuthorsError(undefined)
    },
  })

  const set = (changes: Partial<SourceInput>) => setFields((current) => ({ ...current, ...changes }))
  const authors = authorsIn(authorsText)
  const result = cleaned(fields, authors)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (authors.length > MAX_SOURCE_AUTHORS) {
      setAuthorsError(`A source can have at most ${MAX_SOURCE_AUTHORS} authors.`)
      return
    }
    if (authors.some((author) => author.length > MAX_SOURCE_AUTHOR_LENGTH)) {
      setAuthorsError('One of these names is too long. Put each author on a line of their own.')
      return
    }
    save.mutate(
      { id: source?.id ?? null, source: result },
      { onSuccess: (change) => onSaved(change.id) },
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex max-h-[60svh] flex-col gap-4 overflow-y-auto p-0.5">
        <div className="flex items-start gap-2">
          <TextField
            className="flex-1"
            label="DOI"
            autoFocus
            autoComplete="off"
            placeholder="10.1038/nature14539"
            hint="Look it up to fill in the rest, or leave it empty and write the rest yourself."
            error={lookUp.error ? describeError(lookUp.error) : undefined}
            value={fields.doi}
            maxLength={SOURCE_LIMITS.doi}
            pattern="10\.\d{4,9}\/\S+"
            title="A DOI looks like 10.1038/nature14539"
            onChange={(event) => {
              lookUp.reset()
              // Also pasted as a link, or after "doi:".
              const doi = event.target.value.replace(
                /^\s*(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)?/i,
                '',
              )
              set({ doi })
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              if (fields.doi.trim() && !lookUp.isPending) lookUp.mutate(fields.doi.trim())
            }}
          />
          <Button
            variant="secondary"
            className="mt-7"
            loading={lookUp.isPending}
            disabled={!fields.doi.trim()}
            onClick={() => lookUp.mutate(fields.doi.trim())}
          >
            Look up
          </Button>
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-type`} className="text-ui font-medium text-ink-strong">
            Type
          </label>
          <select
            id={`${id}-type`}
            value={fields.type}
            onChange={(event) => set({ type: event.target.value as SourceType })}
            className="h-10 rounded-field bg-canvas px-3 text-ui text-ink-strong ring-1 ring-line-strong ring-inset hover:ring-ink-faint focus-visible:ring-sky"
          >
            {Object.entries(TYPES).map(([type, label]) => (
              <option key={type} value={type}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <TextField
          label="Title"
          required
          pattern=".*\S.*"
          title="A source needs a title"
          value={fields.title}
          maxLength={SOURCE_LIMITS.title}
          onChange={(event) => set({ title: event.target.value })}
        />

        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-authors`} className="text-ui font-medium text-ink-strong">
            Authors
          </label>
          <Textarea
            id={`${id}-authors`}
            rows={3}
            placeholder={'LeCun, Yann\nBengio, Yoshua'}
            aria-invalid={authorsError ? true : undefined}
            aria-describedby={`${id}-authors-hint`}
            value={authorsText}
            onChange={(event) => {
              setAuthorsText(event.target.value)
              setAuthorsError(undefined)
            }}
          />
          <p
            id={`${id}-authors-hint`}
            className={authorsError ? 'text-small text-coral-deep' : 'text-small text-ink-muted'}
          >
            {authorsError ??
              'One per line, surname first, then a comma. An organisation has no comma.'}
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {EXTRA_FIELDS[fields.type].map(([field, label, example]) => (
            <TextField
              key={field}
              label={label}
              placeholder={example}
              value={fields[field]}
              maxLength={SOURCE_LIMITS[field]}
              onChange={(event) => set({ [field]: event.target.value })}
            />
          ))}
          <TextField
            label="Year"
            placeholder="2015"
            value={fields.year}
            maxLength={SOURCE_LIMITS.year}
            onChange={(event) => set({ year: event.target.value })}
          />
          {fields.type === 'WEBSITE' && (
            <TextField
              label="Read on"
              type="date"
              max="9999-12-31"
              value={fields.accessed}
              onChange={(event) => set({ accessed: event.target.value })}
            />
          )}
          <TextField
            label="Web address"
            type="url"
            pattern="[Hh][Tt][Tt][Pp][Ss]?://.+"
            title="A web address starts with https://"
            placeholder="https://"
            value={fields.url}
            maxLength={SOURCE_LIMITS.url}
            onChange={(event) => set({ url: event.target.value })}
          />
        </div>

        {result.title && (
          <div className="flex flex-col gap-1 rounded-card bg-surface-soft px-3 py-2">
            <p className="text-small text-ink-muted">In the list of references</p>
            <p className="text-small wrap-anywhere text-ink-strong">
              {referenceText({ id: '', ...result }, format)
                .map(({ text }) => text)
                .join('')}
            </p>
          </div>
        )}
      </div>

      {save.error && <Notice tone="error">{describeError(save.error)}</Notice>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" loading={save.isPending}>
          {source ? 'Save' : 'Add source'}
        </Button>
      </div>
    </form>
  )
}
