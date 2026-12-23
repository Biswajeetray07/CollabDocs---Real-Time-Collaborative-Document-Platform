import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { paperApi, type FoundWork } from '@/features/paper/api'
import { sourceSummary } from '@/features/paper/citations'
import { usePaperDetails, useSourceChanges } from '@/features/paper/hooks'
import type { SourceInput } from '@/features/paper/types'
import type { SourceSearch } from '../types'

/** As the server checks it. */
const MIN_WORDS_LENGTH = 3
const MAX_WORDS_LENGTH = 200

interface SourceSearchCardProps {
  workspaceId: string
  documentId: string
  searches: SourceSearch[]
}

/** Searches for sources a paper could cite: you run them, and choose what to add. */
export function SourceSearchCard({ workspaceId, documentId, searches }: SourceSearchCardProps) {
  const toast = useToast()
  const { data: details } = usePaperDetails(workspaceId, documentId, { enabled: true })
  const { addAll } = useSourceChanges(workspaceId, documentId)
  /** The key each work got in the paper, by its DOI: one typed there before may have no DOI. */
  const [added, setAdded] = useState<Record<string, string>>({})

  const isInPaper = ({ doi }: SourceInput) =>
    details?.sources.some(
      (source) => source.id === added[doi] || source.doi.toLowerCase() === doi.toLowerCase(),
    ) ?? false

  async function add(source: SourceInput) {
    try {
      const { ids } = await addAll.mutateAsync([source])
      setAdded((current) => ({ ...current, [source.doi]: ids[0] }))
      toast.success('Added to the sources', 'Type @ in the text to cite it.')
    } catch (error) {
      toast.error("Couldn't add the source", describeError(error))
    }
  }

  return (
    <section
      aria-label="Searches for sources"
      className="flex flex-col divide-y divide-line-soft overflow-hidden rounded-card ring-1 ring-line ring-inset"
    >
      {searches.map((search, index) => (
        <Search
          key={index}
          workspaceId={workspaceId}
          documentId={documentId}
          search={search}
          isInPaper={isInPaper}
          adding={addAll.isPending ? addAll.variables[0] : null}
          onAdd={(source) => void add(source)}
        />
      ))}
      <p className="p-3 text-caption text-ink-faint">
        A search sends only its words to Crossref, a register of published work. Read a source before
        you cite it.
      </p>
    </section>
  )
}

interface SearchProps {
  workspaceId: string
  documentId: string
  search: SourceSearch
  isInPaper: (source: SourceInput) => boolean
  /** The source that is being added now. */
  adding: SourceInput | null
  onAdd: (source: SourceInput) => void
}

function Search({ workspaceId, documentId, search, isInPaper, adding, onAdd }: SearchProps) {
  const toast = useToast()
  const [text, setText] = useState(search.words)
  const words = text.trim()
  const { mutate, data, isPending } = useMutation({
    mutationFn: () => paperApi.searchSources(workspaceId, documentId, words),
    onError: (error) => toast.error("Couldn't search", describeError(error)),
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (words.length >= MIN_WORDS_LENGTH && !isPending) mutate()
  }

  return (
    <div className="flex flex-col gap-2 p-3">
      {search.purpose && <p className="text-small font-medium text-ink-strong">{search.purpose}</p>}
      <form onSubmit={submit} className="flex items-center gap-2">
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={MAX_WORDS_LENGTH}
          aria-label="Words to search for"
          className="h-9 min-w-0 flex-1 rounded-field bg-canvas px-3 text-small text-ink ring-1 ring-line ring-inset placeholder:text-ink-faint focus:ring-2 focus:ring-sky focus:outline-none"
        />
        <Button
          type="submit"
          size="sm"
          variant={data ? 'secondary' : 'primary'}
          loading={isPending}
          disabled={words.length < MIN_WORDS_LENGTH}
        >
          Search
        </Button>
      </form>
      {data?.results.length === 0 && (
        <p role="status" className="text-caption text-ink-muted">
          Nothing found. Try fewer or other words.
        </p>
      )}
      {data && data.results.length > 0 && (
        // Focusable, so the keyboard can scroll it.
        <ul
          tabIndex={0}
          aria-label={`Results for ${search.words}`}
          className="flex max-h-96 flex-col divide-y divide-line-soft overflow-y-auto"
        >
          {data.results.map((work) => (
            <Result
              key={work.source.doi}
              work={work}
              isInPaper={isInPaper(work.source)}
              isAdding={adding === work.source}
              disabled={adding !== null}
              onAdd={() => onAdd(work.source)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

interface ResultProps {
  work: FoundWork
  isInPaper: boolean
  isAdding: boolean
  disabled: boolean
  onAdd: () => void
}

function Result({ work, isInPaper, isAdding, disabled, onAdd }: ResultProps) {
  const { source, abstract, citedBy } = work

  return (
    <li className="flex flex-col items-start gap-1 py-2.5">
      <a
        href={`https://doi.org/${encodeURIComponent(source.doi)}`}
        target="_blank"
        rel="noreferrer"
        className="text-small wrap-anywhere text-ink-strong underline decoration-line underline-offset-2 hover:decoration-current"
      >
        {source.title}
      </a>
      <p className="text-caption wrap-anywhere text-ink-muted">
        {sourceSummary({ id: '', ...source })}
        {citedBy > 0 &&
          `. Cited ${citedBy === 1 ? 'once' : `${citedBy.toLocaleString('en')} times`}`}
      </p>
      {abstract && (
        <details>
          <summary className="cursor-pointer text-caption text-ink-muted">Abstract</summary>
          <p className="mt-1 text-caption wrap-anywhere text-ink-muted">{abstract}</p>
        </details>
      )}
      {isInPaper ? (
        <p className="text-caption font-medium text-sky-deep">In your sources</p>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          loading={isAdding}
          disabled={disabled}
          aria-label={`Add ${source.title}`}
          onClick={onAdd}
        >
          Add
        </Button>
      )}
    </li>
  )
}
