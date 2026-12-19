import { useEffect, useMemo, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router'
import { CloseIcon, SearchIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Spinner } from '@/components/ui/spinner'
import { getErrorMessage } from '@/lib/api/api-error'
import { cn } from '@/lib/cn'
import { shortcutLabel } from '@/lib/platform'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { useSearch } from '../queries'
import { itemUrl, locationOf, toItems, useTreeIfAny, type SearchItem } from '../results'
import { MAX_QUERY_LENGTH, MIN_QUERY_LENGTH, SEARCH_DEBOUNCE_MS } from '../types'
import { Highlighted, ResultIcon } from './search-result-parts'

interface SidebarSearchProps {
  workspaceId: string
  /** Kept by the shell: the same search in the sidebar and in the drawer, across pages. */
  text: string
  onTextChange: (text: string) => void
  /** The shell asked for the box (Ctrl/⌘+K, the rail's search icon). */
  focusRequested: boolean
  onFocused: () => void
  /** A result was opened (closes the drawer on small screens). */
  onNavigate: () => void
}

/**
 * Searching this workspace, in the sidebar: type in the box and the matching documents and
 * folders replace the folder tree below it (the sidebar shows the tree again once the box is
 * empty). Results stay while you open them one after another; Esc clears the box.
 */
export function SidebarSearch({
  workspaceId,
  text,
  onTextChange,
  focusRequested,
  onFocused,
  onNavigate,
}: SidebarSearchProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const searching = text.trim().length > 0
  const query = useDebouncedValue(text.trim(), SEARCH_DEBOUNCE_MS)
  const search = useSearch(workspaceId, query)
  const items = useMemo(() => toItems(search.data), [search.data])

  // Asked for: focus the box (only the visible copy: the drawer's, or the sidebar's).
  useEffect(() => {
    const input = inputRef.current
    if (!focusRequested || !input || input.offsetParent === null) return
    input.focus()
    input.select()
    onFocused()
  }, [focusRequested, onFocused])

  const resultLinks = () =>
    Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-search-result]') ?? [])

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && text) {
      event.preventDefault()
      // Only the search clears (the drawer it may be in stays open).
      event.stopPropagation()
      onTextChange('')
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      resultLinks()[0]?.focus()
    } else if (event.key === 'Enter' && items[0]) {
      event.preventDefault()
      navigate(itemUrl(items[0]))
      onNavigate()
    }
  }

  // ↑/↓ move between results; ↑ from the first goes back to the box; Esc back to the box.
  function handleListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const links = resultLinks()
    const index = links.indexOf(document.activeElement as HTMLElement)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      links[Math.min(index + 1, links.length - 1)]?.focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (index <= 0) inputRef.current?.focus()
      else links[index - 1]?.focus()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      inputRef.current?.focus()
    }
  }

  return (
    // data-keep-focus: opening a result leaves focus here, so the list can still be walked.
    <div data-keep-focus className={cn('flex flex-col gap-3', searching && 'min-h-0 flex-1')}>
      <div className="flex h-9 w-full items-center gap-2 rounded-field bg-canvas px-2.5 text-ui ring-1 ring-line-soft ring-inset transition-shadow focus-within:ring-2 focus-within:ring-sky">
        <SearchIcon className="size-4 shrink-0 text-ink-faint" />
        <input
          ref={inputRef}
          type="search"
          value={text}
          onChange={(event) => onTextChange(event.target.value)}
          onKeyDown={handleInputKeyDown}
          maxLength={MAX_QUERY_LENGTH}
          placeholder="Search this workspace"
          aria-label="Search this workspace"
          className="min-w-0 flex-1 bg-transparent text-ink-strong placeholder:text-ink-muted focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {text ? (
          <button
            type="button"
            onClick={() => {
              onTextChange('')
              inputRef.current?.focus()
            }}
            aria-label="Clear the search"
            title="Clear (Esc)"
            className="flex size-5 shrink-0 items-center justify-center rounded-full text-ink-faint hover:bg-surface-soft hover:text-ink-strong"
          >
            <CloseIcon className="size-3.5" />
          </button>
        ) : (
          <Kbd>{shortcutLabel('K')}</Kbd>
        )}
      </div>

      {searching && (
        <div
          ref={listRef}
          onKeyDown={handleListKeyDown}
          aria-live="polite"
          className="-mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1"
        >
          <Results
            query={query}
            typing={text.trim() !== query}
            search={search}
            items={items}
            workspaceId={workspaceId}
            onNavigate={onNavigate}
          />
        </div>
      )}
    </div>
  )
}

function Results({
  query,
  typing,
  search,
  items,
  workspaceId,
  onNavigate,
}: {
  query: string
  typing: boolean
  search: ReturnType<typeof useSearch>
  items: SearchItem[]
  workspaceId: string
  onNavigate: () => void
}) {
  const tree = useTreeIfAny(workspaceId)

  if (query.length < MIN_QUERY_LENGTH) {
    return typing ? null : <Note>Type at least {MIN_QUERY_LENGTH} characters.</Note>
  }
  if (search.isError && !search.data) {
    return (
      <div className="flex flex-col items-start gap-2 px-2 py-3">
        <p className="text-small text-coral-deep">{getErrorMessage(search.error)}</p>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void search.refetch()}
          loading={search.isFetching}
        >
          Try again
        </Button>
      </div>
    )
  }
  if (!search.data) {
    return (
      <div className="flex justify-center py-6 text-ink-faint">
        <Spinner className="size-4" label="Searching" />
      </div>
    )
  }
  if (items.length === 0) {
    return <Note>Nothing in this workspace matches “{search.data.query}”.</Note>
  }

  const term = search.data.query
  const documents = items.filter((item) => item.kind === 'document')
  const folders = items.filter((item) => item.kind === 'folder')

  const row = (item: SearchItem) => (
    <ResultLink
      key={`${item.kind}-${item.result.id}`}
      item={item}
      term={term}
      location={locationOf(item, { showWorkspace: false, tree })}
      onNavigate={onNavigate}
    />
  )

  return (
    <>
      {documents.length > 0 && (
        <Group title="Documents" count={documents.length}>
          {documents.map(row)}
        </Group>
      )}
      {folders.length > 0 && (
        <Group title="Folders" count={folders.length}>
          {folders.map(row)}
        </Group>
      )}
    </>
  )
}

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-0.5 pb-2">
      <p className="flex items-center justify-between px-2 pt-1 pb-1 font-mono text-micro font-medium tracking-widest whitespace-nowrap text-ink-faint uppercase">
        <span>{title}</span>
        <span>{count}</span>
      </p>
      {children}
    </section>
  )
}

function ResultLink({
  item,
  term,
  location,
  onNavigate,
}: {
  item: SearchItem
  term: string
  location: string
  onNavigate: () => void
}) {
  const snippet = item.kind === 'document' ? item.result.snippet : null

  return (
    <NavLink
      to={itemUrl(item)}
      onClick={onNavigate}
      data-search-result=""
      className={({ isActive }) =>
        cn(
          'flex items-start gap-2 rounded-field px-2 py-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-sky focus-visible:outline-none',
          isActive ? 'bg-canvas ring-1 ring-line-soft ring-inset' : 'hover:bg-canvas/70',
        )
      }
    >
      <ResultIcon kind={item.kind} size="sm" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-ui text-ink-strong">
          <Highlighted text={item.result.name} term={term} />
        </span>
        <span className="truncate text-caption text-ink-faint">{location}</span>
        {snippet && (
          <span className="mt-0.5 line-clamp-2 text-caption text-ink-muted">
            <Highlighted text={snippet} term={term} />
          </span>
        )}
      </span>
    </NavLink>
  )
}

function Note({ children }: { children: ReactNode }) {
  return <p className="px-2 py-3 text-small text-ink-muted">{children}</p>
}
