import { MoreIcon } from '@/components/icons'
import { buttonStyles } from '@/components/ui/button-styles'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { cn } from '@/lib/cn'
import { useDocumentActions } from '../document-actions-context'
import type { TreeItem } from '../types'

/** Which actions to offer. Without it, the workspace role decides (editors get everything). */
export interface ItemPermissions {
  rename: boolean
  move: boolean
  remove: boolean
}

interface ItemMenuProps {
  target: TreeItem
  /** Tree rows show it only on hover or focus; elsewhere it is always visible. */
  revealOnHover?: boolean
  /** Exact permissions, when known (the document page asks the server). */
  permissions?: ItemPermissions
}

/** ⋯ for a folder or document: new inside (folders), rename, move, delete. */
export function ItemMenu({ target, revealOnHover = false, permissions }: ItemMenuProps) {
  const actions = useDocumentActions()
  const can = permissions ?? {
    rename: actions.canEdit,
    move: actions.canEdit,
    remove: actions.canEdit,
  }
  if (!can.rename && !can.move && !can.remove) return null

  const isFolder = target.kind === 'folder'
  const canCreateInside = isFolder && actions.canEdit

  return (
    <Menu
      label={`Actions for ${target.item.name}`}
      triggerClassName={cn(
        buttonStyles({ variant: 'ghost', size: 'sm', iconOnly: true }),
        revealOnHover &&
          'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100',
      )}
      trigger={<MoreIcon className="size-4" />}
    >
      {canCreateInside && (
        <>
          <MenuItem onSelect={() => actions.createDocument(target.item.id)}>
            New document here
          </MenuItem>
          <MenuItem onSelect={() => actions.createFolder(target.item.id)}>
            New folder here
          </MenuItem>
          <MenuSeparator />
        </>
      )}
      {can.rename && <MenuItem onSelect={() => actions.rename(target)}>Rename…</MenuItem>}
      {can.move && <MenuItem onSelect={() => actions.move(target)}>Move to…</MenuItem>}
      {can.remove && (
        <>
          {(can.rename || can.move) && <MenuSeparator />}
          <MenuItem tone="danger" onSelect={() => actions.remove(target)}>
            Delete…
          </MenuItem>
        </>
      )}
    </Menu>
  )
}
