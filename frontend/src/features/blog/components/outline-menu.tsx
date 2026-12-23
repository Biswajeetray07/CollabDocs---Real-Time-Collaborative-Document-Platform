import { useEditorState, type Editor } from '@tiptap/react'
import { buttonStyles } from '@/components/ui/button-styles'
import { Menu, MenuItem } from '@/components/ui/menu'
import { labelsIn } from '@/features/paper/numbering'
import type { PaperFormat } from '@/features/paper/types'
import { cn } from '@/lib/cn'

/** Indent by heading level. */
const indents: Record<number, string> = { 2: 'pl-4', 3: 'pl-8' }

interface OutlineMenuProps {
  editor: Editor
  /** Research papers: the headings are numbered as this format does. */
  paperFormat?: PaperFormat
}

/** The document's headings; choosing one scrolls to it. */
export function OutlineMenu({ editor, paperFormat }: OutlineMenuProps) {
  const headings = useEditorState({
    editor,
    selector: ({ editor }) => {
      const { doc } = editor.state
      const numbers = paperFormat && labelsIn(doc, paperFormat)
      const found: { pos: number; level: number; text: string }[] = []
      doc.forEach((node, pos) => {
        const title = node.textContent.trim()
        if (node.type.name === 'heading' && title) {
          const text = [numbers?.get(pos)?.text, title].filter(Boolean).join(' ')
          found.push({ pos, level: Number(node.attrs.level), text })
        }
      })
      return found
    },
  })

  function show(pos: number) {
    const element = editor.view.nodeDOM(pos)
    if (element instanceof HTMLElement) {
      element.scrollIntoView({ block: 'start', behavior: 'smooth' })
    }
  }

  return (
    <Menu
      label="Outline"
      triggerClassName={buttonStyles({ variant: 'ghost', size: 'sm' })}
      trigger="Outline"
      menuClassName="max-h-[60svh] w-72 overflow-y-auto"
      header={
        headings.length === 0 && (
          <p className="text-small text-ink-muted">
            Headings you add are listed here.
          </p>
        )
      }
    >
      {headings.map(({ pos, level, text }) => (
        <MenuItem key={pos} onSelect={() => show(pos)}>
          <span className={cn('truncate', indents[level])}>{text}</span>
        </MenuItem>
      ))}
    </Menu>
  )
}
