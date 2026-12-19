import { useState, type CSSProperties, type ReactNode } from 'react'
import { NavLink, useMatch } from 'react-router'
import {
  ChevronRightIcon,
  DocumentIcon,
  FolderIcon,
  PlusIcon,
  RefreshIcon,
} from '@/components/icons'
import { buttonStyles } from '@/components/ui/button-styles'
import { Eyebrow } from '@/components/ui/eyebrow'
import { Menu, MenuItem } from '@/components/ui/menu'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/cn'
import { useDocumentActions } from '../document-actions-context'
import { readOpenFolders, saveOpenFolders, type OpenFolders } from '../open-folders'
import { documentUrl, folderUrl } from '../paths'
import { useWorkspaceTree } from '../queries'
import { folderPath, parentKey, ROOT, type Tree } from '../tree'
import { useDragSource, useDropTarget } from '../drag-and-drop'
import type { DocumentItem, Folder, TreeItem } from '../types'
import { ItemMenu } from './item-menu'

/**
 * Sidebar: the folders and documents of the current workspace. Render it keyed by workspace
 * id, so each workspace keeps its own open folders.
 */
export function DocumentTree({ onNavigate }: { onNavigate: () => void }) {
  const actions = useDocumentActions()
  const { workspaceId } = actions
  const { tree, error, retry, retrying } = useWorkspaceTree(workspaceId)
  const [explicit, setExplicit] = useState<OpenFolders>(() => readOpenFolders(workspaceId))

  const currentDocumentId = useMatch('/w/:workspaceId/d/:documentId')?.params.documentId
  const currentFolderId = useMatch('/w/:workspaceId/f/:folderId')?.params.folderId

  // The folders leading to the current page open by themselves (unless closed by hand).
  const currentFolderOfPage =
    currentFolderId ??
    (tree && currentDocumentId ? findDocument(tree, currentDocumentId)?.folderId : null) ??
    null
  const ancestors = new Set(
    tree ? folderPath(tree, currentFolderOfPage).map((folder) => folder.id) : [],
  )

  const isOpen = (folderId: string) => explicit[folderId] ?? ancestors.has(folderId)
  const rootDrop = useDropTarget({ tree, folderId: null })

  function setOpen(folderId: string, open: boolean) {
    setExplicit((current) => {
      const next = { ...current, [folderId]: open }
      saveOpenFolders(workspaceId, next)
      return next
    })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {/* Dropping on the heading moves an item to the workspace root. */}
      <div
        {...rootDrop.dropProps}
        className={cn(
          'flex min-h-8 items-center justify-between gap-2 rounded-field px-2 transition-colors',
          rootDrop.isOver && 'bg-sky-wash ring-1 ring-sky-line ring-inset',
        )}
      >
        <Eyebrow>{rootDrop.isOver ? 'Move to the top level' : 'Documents'}</Eyebrow>
        {actions.canEdit && (
          <Menu
            label="New document or folder"
            align="end"
            triggerClassName={buttonStyles({ variant: 'ghost', size: 'sm', iconOnly: true })}
            trigger={<PlusIcon className="size-4" />}
            menuClassName="min-w-48"
          >
            <MenuItem
              icon={<DocumentIcon className="size-4" />}
              onSelect={() => actions.createDocument(null)}
            >
              New document
            </MenuItem>
            <MenuItem
              icon={<FolderIcon className="size-4" />}
              onSelect={() => actions.createFolder(null)}
            >
              New folder
            </MenuItem>
          </Menu>
        )}
      </div>

      {error ? (
        <div className="flex flex-col items-start gap-2 px-2 text-small text-coral-deep">
          Couldn't load documents.
          <button
            type="button"
            onClick={retry}
            className="inline-flex items-center gap-1.5 font-medium text-sky-deep hover:underline"
          >
            {retrying ? <Spinner className="size-3.5" /> : <RefreshIcon className="size-3.5" />}
            Try again
          </button>
        </div>
      ) : !tree ? (
        <div className="flex justify-center py-4 text-ink-faint">
          <Spinner label="Loading documents" />
        </div>
      ) : isEmpty(tree) ? (
        <p className="px-2 text-small text-ink-faint">
          {actions.canEdit ? 'No documents yet. Use + to create one.' : 'No documents yet.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-px overflow-y-auto pb-2">
          <Level
            tree={tree}
            parent={ROOT}
            depth={0}
            isOpen={isOpen}
            setOpen={setOpen}
            onNavigate={onNavigate}
          />
        </ul>
      )}
    </div>
  )
}

interface LevelProps {
  tree: Tree
  parent: string
  depth: number
  isOpen: (folderId: string) => boolean
  setOpen: (folderId: string, open: boolean) => void
  onNavigate: () => void
}

/** One level of the tree: its folders (each with its own level when open), then documents. */
function Level({ tree, parent, depth, isOpen, setOpen, onNavigate }: LevelProps) {
  const folders = tree.childFolders.get(parent) ?? []
  const documents = tree.childDocuments.get(parent) ?? []

  return (
    <>
      {folders.map((folder) => (
        <FolderNode
          key={folder.id}
          folder={folder}
          tree={tree}
          depth={depth}
          isOpen={isOpen}
          setOpen={setOpen}
          onNavigate={onNavigate}
        />
      ))}
      {documents.map((document) => (
        <DocumentNode key={document.id} document={document} depth={depth} onNavigate={onNavigate} />
      ))}
    </>
  )
}

const indentStyle = (depth: number): CSSProperties => ({ paddingLeft: `${0.25 + depth * 0.875}rem` })

/** A folder row (drag it, or drop things on it), and its contents when open. */
function FolderNode({
  folder,
  tree,
  depth,
  isOpen,
  setOpen,
  onNavigate,
}: Omit<LevelProps, 'parent'> & { folder: Folder }) {
  const { workspaceId } = useDocumentActions()
  const target: TreeItem = { kind: 'folder', item: folder }
  const open = isOpen(folder.id)
  const { dragProps, isDragging } = useDragSource(target)
  const { dropProps, isOver } = useDropTarget({
    tree,
    folderId: folder.id,
    // Hovering a closed folder while dragging opens it, to reach the folders inside.
    onHoverOpen: () => setOpen(folder.id, true),
  })

  return (
    <li>
      <Row dropProps={dropProps} isOver={isOver} isDragging={isDragging}>
        <div className="flex min-w-0 flex-1 items-center gap-0.5" style={indentStyle(depth)}>
          <button
            type="button"
            aria-expanded={open}
            aria-label={open ? `Close ${folder.name}` : `Open ${folder.name}`}
            onClick={() => setOpen(folder.id, !open)}
            className="flex size-6 shrink-0 items-center justify-center rounded-chip text-ink-faint hover:bg-canvas hover:text-ink-strong"
          >
            <ChevronRightIcon className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
          </button>
          <TreeLink
            to={folderUrl(workspaceId, folder.id)}
            icon={<FolderIcon className="size-4" />}
            label={folder.name}
            dragProps={dragProps}
            onClick={() => {
              setOpen(folder.id, true)
              onNavigate()
            }}
          />
        </div>
        <ItemMenu target={target} revealOnHover />
      </Row>
      {open && (
        <ul className="flex flex-col gap-px">
          <Level
            tree={tree}
            parent={folder.id}
            depth={depth + 1}
            isOpen={isOpen}
            setOpen={setOpen}
            onNavigate={onNavigate}
          />
          {isFolderEmpty(tree, folder) && (
            <li
              className="py-1 text-caption text-ink-faint"
              style={{ paddingLeft: `${0.25 + (depth + 1) * 0.875 + 1.625}rem` }}
            >
              Empty
            </li>
          )}
        </ul>
      )}
    </li>
  )
}

function DocumentNode({
  document,
  depth,
  onNavigate,
}: {
  document: DocumentItem
  depth: number
  onNavigate: () => void
}) {
  const { workspaceId } = useDocumentActions()
  const target: TreeItem = { kind: 'document', item: document }
  const { dragProps, isDragging } = useDragSource(target)

  return (
    <li>
      <Row isDragging={isDragging}>
        {/* The chevron column stays empty for documents, so names line up with folders. */}
        <div className="flex min-w-0 flex-1 items-center gap-0.5" style={indentStyle(depth)}>
          <span className="size-6 shrink-0" />
          <TreeLink
            to={documentUrl(workspaceId, document.id)}
            icon={<DocumentIcon className="size-4" />}
            label={document.name}
            dragProps={dragProps}
            onClick={onNavigate}
          />
        </div>
        <ItemMenu target={target} revealOnHover />
      </Row>
    </li>
  )
}

function Row({
  dropProps,
  isOver = false,
  isDragging = false,
  children,
}: {
  dropProps?: ReturnType<typeof useDropTarget>['dropProps']
  isOver?: boolean
  isDragging?: boolean
  children: ReactNode
}) {
  return (
    <div
      {...dropProps}
      className={cn(
        'group flex items-center gap-1 rounded-field pr-1 transition-colors',
        isOver && 'bg-sky-wash ring-1 ring-sky-line ring-inset',
        isDragging && 'opacity-50',
      )}
    >
      {children}
    </div>
  )
}

function TreeLink({
  to,
  icon,
  label,
  dragProps,
  onClick,
}: {
  to: string
  icon: ReactNode
  label: string
  dragProps: ReturnType<typeof useDragSource>['dragProps']
  onClick: () => void
}) {
  return (
    <NavLink
      to={to}
      end
      onClick={onClick}
      title={label}
      {...dragProps}
      className={({ isActive }) =>
        cn(
          'flex h-8 min-w-0 flex-1 items-center gap-2 rounded-field px-1.5 text-ui transition-colors',
          isActive
            ? 'bg-canvas font-medium text-ink-strong ring-1 ring-line-soft ring-inset'
            : 'text-ink-muted hover:bg-canvas/70 hover:text-ink-strong',
        )
      }
    >
      <span className="shrink-0 text-ink-faint">{icon}</span>
      <span className="truncate">{label}</span>
    </NavLink>
  )
}

function findDocument(tree: Tree, documentId: string): DocumentItem | undefined {
  for (const list of tree.childDocuments.values()) {
    const found = list.find((document) => document.id === documentId)
    if (found) return found
  }
  return undefined
}

function isEmpty(tree: Tree): boolean {
  return !tree.childFolders.get(ROOT)?.length && !tree.childDocuments.get(ROOT)?.length
}

function isFolderEmpty(tree: Tree, folder: Folder): boolean {
  const key = parentKey(folder.id)
  return !tree.childFolders.get(key)?.length && !tree.childDocuments.get(key)?.length
}
