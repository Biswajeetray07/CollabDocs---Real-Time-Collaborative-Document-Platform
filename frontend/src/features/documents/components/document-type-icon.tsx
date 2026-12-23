import { createElement } from 'react'
import { documentTypes } from '../document-types'
import type { DocumentType } from '../types'

/** The icon of a document's type, wherever documents are listed. */
export function DocumentTypeIcon({ type, className }: { type: DocumentType; className?: string }) {
  return createElement(documentTypes[type].icon, { className })
}
