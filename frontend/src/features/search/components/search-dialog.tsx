import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useNavigate } from 'react-router'
import { SearchIcon } from '@/components/icons'
import { Kbd } from '@/components/ui/kbd'
import { QueryError } from '@/components/ui/query-error'
import { Spinner } from '@/components/ui/spinner'
import { useWorkspaces } from '@/features/workspaces/queries'
import { cn } from '@/lib/cn'
import { formatShortDate } from '@/lib/format'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { useSearch } from '../queries'
import { itemUrl, locationOf, toItems, useTreeIfAny, type SearchItem } from '../results'
import {
  MAX_QUERY_LENGTH,
  MIN_QUERY_LENGTH,
  SEARCH_DEBOUNCE_MS,
  type SearchScope,
} from '../types'
import { Highlighted, ResultIcon } from './search-result-parts'

interface SearchDialogProps {
  /** The workspace you are in, if any: "this workspace" searches it. */
  workspaceId: string | null
  scope: SearchScope
  onScopeChange: (scope: SearchScope) => void
  onClose: () => void
}

/**
 * Search, as a command palette (the top bar's "search all workspaces"): type, move with ↑/↓,
 * open with Enter. Tab narrows it to this workspace and back. Mounted while open (the shell
 * unmounts it on close). Searching just this workspace is usually done in the sidebar.
 */
export default function SearchDialog({
  workspaceId,
  scope,
  onScopeChange,
  onClose,
}: SearchDialogProps) {
  const navigate = useNavigate()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const [text, setText] = useState('')
  const query = useDebouncedValue(text.trim(), SEARCH_DEBOUNCE_MS)

  // Outside a workspace there is only "all workspaces".
  const inWorkspace = scope === 'workspace' && workspaceId !== null
  const workspaceName = useWorkspaces().data?.find((w) => w.id === workspaceId)?.name ?? null
  const search = useSearch(inWorkspace ? workspaceId : null, query)
  const tree = useTreeIfAny(workspaceId)

  const results = search.data
  const items = useMemo(() => toItems(results), [results])

  // The first result is the active one whenever the results change.
  const [active, setActive] = useState(0)
  const [activeFor, setActiveFor] = useState(items)
  if (activeFor !== items) {
    setActiveFor(items)
    setActive(0)
  }

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  // The active result stays in view while moving with the keys.
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [active])

  function open(item: SearchItem | undefined) {
    if (!item) return
    navigate(itemUrl(item))
    onClose()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        if (items.length > 0) setActive((index) => (index + 1) % items.length)
        break
      case 'ArrowUp':
        event.preventDefault()
        if (items.length > 0) setActive((index) => (index - 1 + items.length) % items.length)
        break
      case 'Enter':
        event.preventDefault()
        open(items[active])
        break
      case 'Tab':
        // Tab widens or narrows the search instead of leaving the box.
        if (workspaceId && !event.shiftKey) {
          event.preventDefault()
          onScopeChange(scope === 'workspace' ? 'all' : 'workspace')
        }
        break
    }
  }

  const where = inWorkspace ? (workspaceName ?? 'this workspace') : 'all your workspaces'
  const tooShort = query.length < MIN_QUERY_LENGTH

  let body: ReactNode
  if (tooShort) {
    body = (
      <Message>
        Type at least {MIN_QUERY_LENGTH} characters to search {where}.
      </Message>
    )
  } else if (search.isError && !results) {
    body = (
      <div className="p-4">
        <QueryError
          what="the results"
          error={search.error}
          onRetry={() => void search.refetch()}
          retrying={search.isFetching}
        />
      </div>
    )
  } else if (!results) {
    body = (
      <div className="flex justify-center py-10 text-ink-faint">
        <Spinner className="size-5" label="Searching" />
      </div>
    )
  } else if (items.length === 0) {
    body = (
      <Message>
        No documents or folders in {where} match “{results.query}”.
      </Message>
    )
  } else {
    const documentCount = results.documents.length
    body = (
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label="Results"
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2"
      >
        {items.map((item, index) => (
          <ResultGroupStart
            key={`${item.kind}-${item.result.id}`}
            title={
              index === 0 && item.kind === 'document'
                ? 'Documents'
                : index === documentCount && item.kind === 'folder'
                  ? 'Folders'
                  : null
            }
          >
            <ResultRow
              id={`${listId}-${index}`}
              index={index}
              item={item}
              term={results.query}
              active={index === active}
              location={locationOf(item, {
                showWorkspace: !inWorkspace,
                tree: item.result.workspaceId === workspaceId ? tree : null,
              })}
              onHover={() => setActive(index)}
              onOpen={() => open(item)}
            />
          </ResultGroupStart>
        ))}
      </div>
    )
  }

  return (
    <dialog
      ref={dialogRef}
      aria-label="Search"
      onClose={onClose}
      onClick={(event) => {
        // A click on the backdrop lands on the <dialog> itself.
        if (event.target === event.currentTarget) onClose()
      }}
      className="mx-auto mt-[10svh] mb-auto w-[calc(100%-2rem)] max-w-2xl overflow-hidden rounded-dialog bg-canvas p-0 text-ink shadow-dialog ring-1 ring-line-soft open:animate-rise-in backdrop:bg-ink-strong/30 backdrop:backdrop-blur-[2px] max-sm:m-0 max-sm:h-svh max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:rounded-none"
    >
      <div className="flex max-h-[min(36rem,80svh)] flex-col max-sm:h-full max-sm:max-h-none">
        <div className="flex shrink-0 items-center gap-2 border-b border-line-soft px-4 py-3">
          <SearchIcon className="size-5 shrink-0 text-ink-faint" />
          <input
            autoFocus
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={handleKeyDown}
            maxLength={MAX_QUERY_LENGTH}
            placeholder={inWorkspace ? 'Search this workspace' : 'Search all workspaces'}
            aria-label={inWorkspace ? `Search ${where}` : 'Search all workspaces'}
            role="combobox"
            aria-expanded={items.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={items.length > 0 ? `${listId}-${active}` : undefined}
            className="min-w-0 flex-1 bg-transparent text-body text-ink-strong placeholder:text-ink-faint focus:outline-none"
          />
          {search.isFetching && !tooShort && (
            <Spinner className="size-4 shrink-0 text-ink-faint" label="Searching" />
          )}
          <ScopeChip
            scope={inWorkspace ? 'workspace' : 'all'}
            workspaceName={workspaceName}
            canSwitch={workspaceId !== null}
            onSwitch={() => onScopeChange(scope === 'workspace' ? 'all' : 'workspace')}
          />
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 text-small font-semibold text-ink-muted hover:text-ink-strong sm:hidden"
          >
            Cancel
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col">{body}</div>

        <div className="hidden shrink-0 items-center gap-4 border-t border-line-soft px-4 py-2 text-caption whitespace-nowrap text-ink-faint sm:flex">
          <span className="flex items-center gap-1.5">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> move
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>Enter</Kbd> open
          </span>
          {workspaceId && (
            <span className="flex items-center gap-1.5">
              <Kbd>Tab</Kbd> {inWorkspace ? 'all workspaces' : 'this workspace'}
            </span>
          )}
          <span className="ml-auto flex items-center gap-1.5">
            <Kbd>Esc</Kbd> close
          </span>
        </div>
      </div>
    </dialog>
  )
}

function ResultGroupStart({ title, children }: { title: string | null; children: ReactNode }) {
  return (
    <>
      {title && (
        <p
          role="presentation"
          className="px-2.5 pt-2 pb-1 font-mono text-micro font-medium tracking-widest text-ink-faint uppercase"
        >
          {title}
        </p>
      )}
      {children}
    </>
  )
}

interface ResultRowProps {
  id: string
  index: number
  item: SearchItem
  term: string
  active: boolean
  location: string
  onHover: () => void
  onOpen: () => void
}

function ResultRow({ id, index, item, term, active, location, onHover, onOpen }: ResultRowProps) {
  const isDocument = item.kind === 'document'
  const snippet = isDocument ? item.result.snippet : null

  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      data-index={index}
      onMouseMove={onHover}
      // Keep the focus in the search box.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onOpen}
      className={cn(
        'flex cursor-pointer items-start gap-3 rounded-field px-2.5 py-2',
        active ? 'bg-surface-soft' : 'hover:bg-surface-soft/60',
      )}
    >
      <ResultIcon kind={item.kind} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-ui font-medium text-ink-strong">
            <Highlighted text={item.result.name} term={term} />
          </span>
          <span className="shrink-0 font-mono text-micro text-ink-faint">
            {formatShortDate(item.result.updatedAt)}
          </span>
        </span>
        <span className="truncate text-caption text-ink-muted">{location}</span>
        {snippet && (
          <span className="line-clamp-2 text-small text-ink">
            <Highlighted text={snippet} term={term} />
          </span>
        )}
      </span>
    </div>
  )
}

function ScopeChip({
  scope,
  workspaceName,
  canSwitch,
  onSwitch,
}: {
  scope: SearchScope
  workspaceName: string | null
  canSwitch: boolean
  onSwitch: () => void
}) {
  const label = scope === 'workspace' ? `In ${workspaceName ?? 'this workspace'}` : 'All workspaces'

  return (
    <button
      type="button"
      disabled={!canSwitch}
      onClick={onSwitch}
      title={
        canSwitch
          ? scope === 'workspace'
            ? 'Search all workspaces instead'
            : 'Search only this workspace'
          : undefined
      }
      className="flex h-7 max-w-40 shrink-0 items-center rounded-full bg-surface-soft px-2.5 text-caption font-semibold whitespace-nowrap text-ink-muted ring-1 ring-line-soft ring-inset transition-colors hover:text-ink-strong disabled:cursor-default disabled:hover:text-ink-muted"
    >
      <span className="truncate">{label}</span>
    </button>
  )
}

function Message({ children }: { children: ReactNode }) {
  return <p className="px-4 py-8 text-center text-small text-ink-muted">{children}</p>
}
