import { MenuItem } from '@/components/ui/menu'
import { useDocumentActions } from '../document-actions-context'
import { creatableTypes, documentTypes } from '../document-types'
import { DocumentTypeIcon } from './document-type-icon'

interface NewDocumentItemsProps {
  /** null = the workspace root. */
  folderId: string | null
  onChoose?: () => void
}

/** Inside a <Menu>: one item per document type, each creating it in the folder. */
export function NewDocumentItems({ folderId, onChoose }: NewDocumentItemsProps) {
  const actions = useDocumentActions()

  return creatableTypes.map((type) => (
    <MenuItem
      key={type}
      icon={<DocumentTypeIcon type={type} className="size-4" />}
      onSelect={() => {
        onChoose?.()
        actions.createDocument(folderId, type)
      }}
    >
      {documentTypes[type].label}
    </MenuItem>
  ))
}
