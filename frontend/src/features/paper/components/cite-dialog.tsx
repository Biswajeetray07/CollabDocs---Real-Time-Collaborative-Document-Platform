import { useState, type FormEvent } from 'react'
import { PlusIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Notice } from '@/components/ui/notice'
import { sourceSummary } from '../citations'
import { NOT_IN_PAGE, type Cite } from '../cites'
import { MAX_SOURCES, type PaperDetails, type PaperSource } from '../types'
import { SourceForm } from './source-form'

interface CiteFormProps {
  workspaceId: string
  documentId: string
  details: PaperDetails
  /** What the citation being changed names; null for a new one. */
  cites: Cite[] | null
  /** Without sources: remove the citation. */
  onCite: (cites: Cite[]) => void
  onClose: () => void
}

/** Chooses the sources of a citation: the paper's own, or a new one. */
export function CiteDialog({ open, ...props }: CiteFormProps & { open: boolean }) {
  return (
    <Dialog
      open={open}
      onClose={props.onClose}
      title={props.cites ? 'Edit citation' : 'Cite a source'}
      size="lg"
    >
      {/* Drawn only while the dialog is open, so it always starts from the citation. */}
      <CiteForm {...props} />
    </Dialog>
  )
}

/** Every word of the search is somewhere in the source. */
function matches(source: PaperSource, search: string): boolean {
  const text = [source.title, ...source.authors, source.year, source.container, source.doi]
    .join(' ')
    .toLowerCase()
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word))
}

function CiteForm({ workspaceId, documentId, details, cites, onCite, onClose }: CiteFormProps) {
  const { sources, format } = details
  const isKnown = ({ id }: Cite) => sources.some((source) => source.id === id)
  const [chosen, setChosen] = useState<Cite[]>(() => (cites ?? []).filter(isKnown))
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(sources.length === 0)

  const found = sources.filter((source) => matches(source, search.trim()))
  const lostSource = cites !== null && !cites.every(isKnown)

  const add = (id: string) => setChosen((current) => [...current, { id, page: '' }])
  const remove = (id: string) => setChosen((current) => current.filter((cite) => cite.id !== id))

  if (adding) {
    return (
      <SourceForm
        workspaceId={workspaceId}
        documentId={documentId}
        format={format}
        onSaved={(id) => {
          add(id)
          setSearch('')
          setAdding(false)
        }}
        onCancel={() => (sources.length === 0 ? onClose() : setAdding(false))}
      />
    )
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const clean = (page: string) => page.replace(/^\s*pp?\.\s*/i, '').trim()
    onCite(chosen.map(({ id, page }) => ({ id, page: clean(page) })))
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {lostSource && (
        <Notice tone="warning">
          A source of this citation was deleted. Choose another, or remove the citation.
        </Notice>
      )}
      <Input
        type="search"
        autoFocus
        aria-label="Search your sources"
        placeholder="Search by title, author or year"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || chosen.length > 0) return
          // Enter right after typing cites the first one found.
          event.preventDefault()
          if (found.length > 0) onCite([{ id: found[0].id, page: '' }])
        }}
      />

      {found.length === 0 ? (
        <p className="text-small text-ink-muted">None of your sources match. Add it as a new one.</p>
      ) : (
        <ul className="flex max-h-[45svh] flex-col gap-1 overflow-y-auto p-0.5">
          {found.map((source) => {
            const cite = chosen.find(({ id }) => id === source.id)
            return (
              <li
                key={source.id}
                className="flex items-start gap-3 rounded-card px-3 py-2 hover:bg-surface-soft"
              >
                <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 flex-none accent-primary"
                    checked={cite !== undefined}
                    onChange={() => (cite ? remove(source.id) : add(source.id))}
                  />
                  <span className="min-w-0">
                    <span className="block text-ui font-medium wrap-anywhere text-ink-strong">
                      {source.title}
                    </span>
                    <span className="block text-small text-ink-muted">{sourceSummary(source)}</span>
                  </span>
                </label>
                {cite && (
                  <div className="w-24 flex-none">
                    <Input
                      aria-label={`Page in ${source.title}`}
                      placeholder="Page"
                      maxLength={50}
                      value={cite.page}
                      onChange={(event) => {
                        const page = event.target.value.replace(NOT_IN_PAGE, '')
                        setChosen((current) =>
                          current.map((item) => (item.id === source.id ? { ...item, page } : item)),
                        )
                      }}
                    />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="secondary"
          size="sm"
          icon={<PlusIcon className="size-4" />}
          disabled={sources.length >= MAX_SOURCES}
          onClick={() => setAdding(true)}
        >
          New source
        </Button>
        <div className="flex gap-2">
          {cites && (
            <Button variant="ghost" size="sm" onClick={() => onCite([])}>
              Remove citation
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={chosen.length === 0}>
            {cites ? 'Save' : 'Cite'}
          </Button>
        </div>
      </div>
    </form>
  )
}
