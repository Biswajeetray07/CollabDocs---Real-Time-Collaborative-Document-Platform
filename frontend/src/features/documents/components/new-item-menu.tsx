import { FolderIcon, PlusIcon } from '@/components/icons'
import { buttonStyles } from '@/components/ui/button-styles'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { cn } from '@/lib/cn'
import { useDocumentActions } from '../document-actions-context'
import type { Folder } from '../types'
import { NewDocumentItems } from './new-document-items'

interface NewItemMenuProps {
  /** Where it is created; null = the workspace root. */
  folder: Folder | null
  /** Tree rows show it only on hover or focus; elsewhere it is always visible. */
  revealOnHover?: boolean
  /** Something was chosen, e.g. to open the folder it goes into. */
  onChoose?: () => void
}

/** +: a new document of any type, or a new folder. Only for those who may create them. */
export function NewItemMenu({ folder, revealOnHover = false, onChoose }: NewItemMenuProps) {
  const actions = useDocumentActions()
  if (!actions.canEdit) return null
  const folderId = folder?.id ?? null

  return (
    <Menu
      label={folder ? `New document or folder in ${folder.name}` : 'New document or folder'}
      triggerClassName={cn(
        buttonStyles({ variant: 'ghost', size: 'sm', iconOnly: true }),
        revealOnHover &&
          'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100',
      )}
      trigger={<PlusIcon className="size-4" />}
      menuClassName="min-w-48"
    >
      <NewDocumentItems folderId={folderId} onChoose={onChoose} />
      <MenuSeparator />
      <MenuItem
        icon={<FolderIcon className="size-4" />}
        onSelect={() => {
          onChoose?.()
          actions.createFolder(folderId)
        }}
      >
        New folder
      </MenuItem>
    </Menu>
  )
}
