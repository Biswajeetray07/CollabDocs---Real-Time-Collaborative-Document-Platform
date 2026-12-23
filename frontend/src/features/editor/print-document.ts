import { DOMSerializer, type Schema } from '@tiptap/pm/model'
import type { JSONContent } from '@tiptap/react'

/** Prints a clean copy of the document: no carets, comment marks or hints. */
export function printDocument(schema: Schema, name: string, content: JSONContent): void {
  const heading = document.createElement('h1')
  heading.textContent = name
  const text = document.createElement('div')
  text.className = 'doc-prose'
  const { content: blocks } = schema.nodeFromJSON(content)
  text.append(DOMSerializer.fromSchema(schema).serializeFragment(blocks))
  printElements(name, [heading, text])
}

/**
 * Opens the browser's print window on these elements alone, where they can be saved as a PDF with
 * real text and working links. index.css hides the rest of the app while they are on the page.
 */
export function printElements(name: string, elements: HTMLElement[]): void {
  const page = document.createElement('div')
  page.className = 'print-page'
  page.append(...elements)
  document.body.append(page)

  // Browsers suggest the tab's title as the file name.
  const tabTitle = document.title
  document.title = name
  window.addEventListener(
    'afterprint',
    () => {
      page.remove()
      document.title = tabTitle
    },
    { once: true },
  )
  window.print()
}
