import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { DocumentIcon, FolderIcon, GridIcon, PlusIcon, RowsIcon } from '@/components/icons'
import { Button, IconButton } from '@/components/ui/button'
import { buttonStyles } from '@/components/ui/button-styles'
import { EmptyState } from '@/components/ui/empty-state'
import { Eyebrow } from '@/components/ui/eyebrow'
import { Menu } from '@/components/ui/menu'
import { QueryError } from '@/components/ui/query-error'
import { Spinner } from '@/components/ui/spinner'
import { Tile, TileBody } from '@/components/ui/tile'
import { cn } from '@/lib/cn'
import { formatRelative } from '@/lib/format'
import { useMinute } from '@/lib/use-now'
import { useDocumentActions } from '../document-actions-context'
import { useDragSource, useDropTarget } from '../drag-and-drop'
import { useItemView, type ItemView } from '../item-view'
import { documentUrl, folderUrl } from '../paths'
import { useWorkspaceTree } from '../queries'
import { parentKey, type Tree } from '../tree'
import type { TreeItem } from '../types'
import { DocumentTypeIcon } from './document-type-icon'
import { ItemMenu } from './item-menu'
import { NewDocumentItems } from './new-document-items'
import { NewItemMenu } from './new-item-menu'

interface FolderContentsProps {
  /** null = the workspace root. */
  folderId: string | null
  title: string
  /** Drawn as one tile of a grid: the heading inside the card, and the items scroll in it. */
  tile?: boolean
  /** The tile's place and height in the grid. */
  className?: string
}

/**
 * What is inside a folder (or the workspace root): subfolders first, then documents, as a list
 * or a grid (the user's choice). Editors get the create buttons and ⋯ menus.
 */
export function FolderContents({
  folderId,
  title,
  tile = false,
  className,
}: FolderContentsProps) {
  const actions = useDocumentActions()
  const { tree, error, retry, retrying } = useWorkspaceTree(actions.workspaceId)
  const [view, setView] = useItemView()

  const key = parentKey(folderId)
  const items: TreeItem[] = tree
    ? [
        ...(tree.childFolders.get(key) ?? []).map((item) => ({ kind: 'folder' as const, item })),
        ...(tree.childDocuments.get(key) ?? []).map((item) => ({
          kind: 'document' as const,
          item,
        })),
      ]
    : []

  let body: ReactNode
  if (error) {
    body = (
      <QueryError
        what="the documents"
        error={error}
        onRetry={retry}
        retrying={retrying}
        className={tile ? 'p-4' : undefined}
      />
    )
  } else if (!tree) {
    body = (
      <div className="flex justify-center py-10 text-ink-faint">
        <Spinner className="size-5" label="Loading documents" />
      </div>
    )
  } else if (items.length === 0) {
    body = (
      <EmptyState
        plain={tile}
        icon={folderId ? <FolderIcon className="size-5" /> : <DocumentIcon className="size-5" />}
        title={folderId ? 'This folder is empty' : 'No documents yet'}
        description={
          actions.canEdit
            ? 'Create a document to start writing, or a folder to keep things organised.'
            : 'Documents your team creates will appear here.'
        }
      />
    )
  } else {
    body = (
      <ul
        className={
          view === 'grid'
            ? cn('grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3', tile && 'p-4')
            : cn(
                'divide-y divide-line-soft',
                !tile && 'overflow-hidden rounded-card bg-canvas shadow-edge',
              )
        }
      >
        {items.map((entry) => (
          <Item
            key={entry.item.id}
            entry={entry}
            tree={tree}
            workspaceId={actions.workspaceId}
            view={view}
          />
        ))}
      </ul>
    )
  }

  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      {items.length > 0 && <ViewSwitch view={view} onChange={setView} />}
      {actions.canEdit && (
        <>
          <Button
            variant="secondary"
            size="sm"
            icon={<FolderIcon className="size-4" />}
            onClick={() => actions.createFolder(folderId)}
          >
            New folder
          </Button>
          <Menu
            label="New document"
            triggerClassName={buttonStyles({ size: 'sm' })}
            trigger={
              <>
                {actions.creatingDocument ? (
                  <Spinner className="size-4" />
                ) : (
                  <PlusIcon className="size-4" />
                )}
                New document
              </>
            }
            menuClassName="min-w-48"
          >
            <NewDocumentItems folderId={folderId} />
          </Menu>
        </>
      )}
    </div>
  )

  if (tile) {
    return (
      <Tile title={title} action={controls} className={className}>
        <TileBody>{body}</TileBody>
      </Tile>
    )
  }

  return (
    <section className={cn('flex min-w-0 flex-col gap-3', className)}>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <Eyebrow>{title}</Eyebrow>
        {controls}
      </div>
      {body}
    </section>
  )
}

function ViewSwitch({ view, onChange }: { view: ItemView; onChange: (view: ItemView) => void }) {
  const option = (value: ItemView, label: string, icon: ReactNode) => (
    <IconButton
      label={label}
      size="sm"
      aria-pressed={view === value}
      onClick={() => onChange(value)}
      className={cn('size-7', view === value && 'bg-canvas text-sky-deep shadow-edge')}
    >
      {icon}
    </IconButton>
  )
  return (
    <div role="group" aria-label="Show as" className="flex items-center gap-0.5 rounded-full bg-ink-strong/6 p-0.5">
      {option('list', 'Show as a list', <RowsIcon className="size-4" />)}
      {option('grid', 'Show as a grid', <GridIcon className="size-4" />)}
    </div>
  )
}

/** "Empty", "1 item", "4 items": what a folder holds directly. */
function folderSize(tree: Tree, folderId: string): string {
  const count =
    (tree.childFolders.get(folderId)?.length ?? 0) + (tree.childDocuments.get(folderId)?.length ?? 0)
  return count === 0 ? 'Empty' : count === 1 ? '1 item' : `${count} items`
}

interface ItemProps {
  entry: TreeItem
  tree: Tree
  workspaceId: string
  view: ItemView
}

/** One folder or document, as a row or a tile: drag it elsewhere, or (folders) drop things on it. */
function Item({ entry, tree, workspaceId, view }: ItemProps) {
  const now = useMinute()
  const isFolder = entry.kind === 'folder'
  const to = isFolder
    ? folderUrl(workspaceId, entry.item.id)
    : documentUrl(workspaceId, entry.item.id)
  const { dragProps, isDragging } = useDragSource(entry)
  // Documents are not drop targets: a drop on one lands nowhere (the "no" cursor shows).
  const { dropProps, isOver } = useDropTarget({ tree: isFolder ? tree : null, folderId: entry.item.id })

  const meta = isFolder
    ? folderSize(tree, entry.item.id)
    : `Updated ${formatRelative(entry.item.updatedAt, now)}`
  const icon = (
    <span
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-field',
        // Yellow for folders, teal for documents: the same in every list.
        isFolder ? 'bg-amber-wash text-amber-deep' : 'bg-sky-wash text-sky-deep',
      )}
    >
      {entry.kind === 'folder' ? (
        <FolderIcon className="size-4" />
      ) : (
        <DocumentTypeIcon type={entry.item.type} className="size-4" />
      )}
    </span>
  )

  if (view === 'grid') {
    return (
      <li
        {...(isFolder ? dropProps : {})}
        className={cn(
          'relative rounded-card transition-[translate,box-shadow] duration-200 ease-out',
          isOver
            ? 'bg-sky-wash ring-1 ring-sky-line ring-inset'
            : 'bg-canvas shadow-edge hover:-translate-y-0.5 hover:shadow-stock',
          isDragging && 'opacity-50',
        )}
      >
        <Link to={to} {...dragProps} className="flex h-full min-h-28 flex-col gap-3 rounded-card p-4">
          {icon}
          <span className="flex min-w-0 flex-col gap-1">
            <span className="line-clamp-2 text-ui font-medium wrap-break-word text-ink-strong">
              {entry.item.name}
            </span>
            <span className="truncate text-caption text-ink-faint">{meta}</span>
          </span>
        </Link>
        <div className="absolute top-2 right-2 flex">
          {entry.kind === 'folder' && <NewItemMenu folder={entry.item} />}
          <ItemMenu target={entry} />
        </div>
      </li>
    )
  }

  return (
    <li
      {...(isFolder ? dropProps : {})}
      className={cn(
        'group flex items-center gap-2 pr-2 transition-colors',
        isOver ? 'bg-sky-wash ring-1 ring-sky-line ring-inset' : 'hover:bg-surface-mist',
        isDragging && 'opacity-50',
      )}
    >
      <Link to={to} {...dragProps} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3">
        {icon}
        <span className="min-w-0 flex-1 truncate text-ui font-medium text-ink-strong">
          {entry.item.name}
        </span>
        <span className="hidden shrink-0 text-caption text-ink-faint sm:inline">
          {meta}
        </span>
      </Link>
      <div className="flex shrink-0">
        {entry.kind === 'folder' && <NewItemMenu folder={entry.item} />}
        <ItemMenu target={entry} />
      </div>
    </li>
  )
}
