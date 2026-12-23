import { useState, type ReactNode } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import {
  BulletListIcon,
  CodeBlockIcon,
  DividerIcon,
  LinkIcon,
  OpenLinkIcon,
  OrderedListIcon,
  QuoteIcon,
  RedoIcon,
  TableIcon,
  TaskListIcon,
  UndoIcon,
} from '@/components/icons'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import type { DocumentType } from '@/features/documents/types'
import { cn } from '@/lib/cn'
import { openableUrl } from '../clean-url'
import { captionTable } from '../paper-extensions'
import { addRequirement } from '../requirement-list'
import { addResumeEntry } from '../resume-entry'
import { LinkDialog } from './link-dialog'

const MOD =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl'

interface EditorToolbarProps {
  editor: Editor
  type: DocumentType
  /** Research papers: cites a source at the cursor, or changes the selected citation. */
  onCite: () => void
  /** Research papers: writes a formula at the cursor, or changes the selected one. */
  onMath: () => void
}

/**
 * Formatting buttons, and what only this type of document has. Each shows its state at the
 * cursor and its keyboard shortcut.
 */
export function EditorToolbar({ editor, type, onCite, onMath }: EditorToolbarProps) {
  const [linkOpen, setLinkOpen] = useState(false)

  // Re-renders only when one of these values changes, not on every keystroke.
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      paragraph: e.isActive('paragraph'),
      h1: e.isActive('heading', { level: 1 }),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      bulletList: e.isActive('bulletList'),
      orderedList: e.isActive('orderedList'),
      taskList: e.isActive('taskList'),
      blockquote: e.isActive('blockquote'),
      codeBlock: e.isActive('codeBlock'),
      link: e.isActive('link'),
      table: e.isActive('table'),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  })

  const chain = () => editor.chain().focus()

  // Clicking a link while editing only places the cursor in it.
  function openLink() {
    const url = openableUrl(String(editor.getAttributes('link').href ?? ''))
    if (url) window.open(url, '_blank', 'noopener,noreferrer')
  }

  function applyLink(url: string | null) {
    setLinkOpen(false)
    if (url === null) {
      chain().extendMarkRange('link').unsetLink().run()
    } else if (editor.state.selection.empty && !editor.isActive('link')) {
      // Nothing selected: insert the address itself as the link text.
      chain()
        .insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] })
        .run()
    } else {
      chain().extendMarkRange('link').setLink({ href: url }).run()
    }
  }

  return (
    <div
      role="toolbar"
      aria-label="Formatting"
      className="flex flex-wrap items-center gap-0.5"
    >
      <Group>
        <ToolButton label="Text" active={state.paragraph} onClick={() => chain().setParagraph().run()}>
          <span className="text-small">Aa</span>
        </ToolButton>
        <ToolButton
          label="Heading 1"
          shortcut={`${MOD}+Alt+1`}
          active={state.h1}
          onClick={() => chain().toggleHeading({ level: 1 }).run()}
        >
          <span className="text-small font-semibold">H1</span>
        </ToolButton>
        <ToolButton
          label="Heading 2"
          shortcut={`${MOD}+Alt+2`}
          active={state.h2}
          onClick={() => chain().toggleHeading({ level: 2 }).run()}
        >
          <span className="text-small font-semibold">H2</span>
        </ToolButton>
        <ToolButton
          label="Heading 3"
          shortcut={`${MOD}+Alt+3`}
          active={state.h3}
          onClick={() => chain().toggleHeading({ level: 3 }).run()}
        >
          <span className="text-small font-semibold">H3</span>
        </ToolButton>
      </Group>

      <Group>
        <ToolButton
          label="Bold"
          shortcut={`${MOD}+B`}
          active={state.bold}
          onClick={() => chain().toggleBold().run()}
        >
          <span className="font-semibold">B</span>
        </ToolButton>
        <ToolButton
          label="Italic"
          shortcut={`${MOD}+I`}
          active={state.italic}
          onClick={() => chain().toggleItalic().run()}
        >
          <span className="font-medium italic">I</span>
        </ToolButton>
        <ToolButton
          label="Underline"
          shortcut={`${MOD}+U`}
          active={state.underline}
          onClick={() => chain().toggleUnderline().run()}
        >
          <span className="underline underline-offset-2">U</span>
        </ToolButton>
        <ToolButton
          label="Strikethrough"
          shortcut={`${MOD}+Shift+S`}
          active={state.strike}
          onClick={() => chain().toggleStrike().run()}
        >
          <span className="line-through">S</span>
        </ToolButton>
        <ToolButton
          label="Inline code"
          shortcut={`${MOD}+E`}
          active={state.code}
          onClick={() => chain().toggleCode().run()}
        >
          <span className="font-mono text-caption">{'</>'}</span>
        </ToolButton>
        <ToolButton
          label={state.link ? 'Edit link' : 'Add link'}
          active={state.link}
          onClick={() => setLinkOpen(true)}
        >
          <LinkIcon className="size-4" />
        </ToolButton>
        {state.link && (
          <ToolButton label="Open link in a new tab" onClick={openLink}>
            <OpenLinkIcon className="size-4" />
          </ToolButton>
        )}
      </Group>

      <Group>
        <ToolButton
          label="Bulleted list"
          shortcut={`${MOD}+Shift+8`}
          active={state.bulletList}
          onClick={() => chain().toggleBulletList().run()}
        >
          <BulletListIcon className="size-4" />
        </ToolButton>
        <ToolButton
          label="Numbered list"
          shortcut={`${MOD}+Shift+7`}
          active={state.orderedList}
          onClick={() => chain().toggleOrderedList().run()}
        >
          <OrderedListIcon className="size-4" />
        </ToolButton>
        <ToolButton
          label="Checklist"
          shortcut={`${MOD}+Shift+9`}
          active={state.taskList}
          onClick={() => chain().toggleTaskList().run()}
        >
          <TaskListIcon className="size-4" />
        </ToolButton>
        <ToolButton
          label="Quote"
          shortcut={`${MOD}+Shift+B`}
          active={state.blockquote}
          onClick={() => chain().toggleBlockquote().run()}
        >
          <QuoteIcon className="size-4" />
        </ToolButton>
        <ToolButton
          label="Code block"
          shortcut={`${MOD}+Alt+C`}
          active={state.codeBlock}
          onClick={() => chain().toggleCodeBlock().run()}
        >
          <CodeBlockIcon className="size-4" />
        </ToolButton>
        <ToolButton label="Divider" onClick={() => chain().setHorizontalRule().run()}>
          <DividerIcon className="size-4" />
        </ToolButton>
        {/* Outside a table it adds one; inside, it changes that table. */}
        {state.table ? (
          <Menu
            label="Table"
            align="start"
            triggerClassName={toolButtonStyles(true)}
            trigger={<TableIcon className="size-4" />}
          >
            {type === 'RESEARCH_PAPER' && (
              <MenuItem onSelect={() => captionTable(editor)}>Caption</MenuItem>
            )}
            <MenuItem onSelect={() => chain().addRowBefore().run()}>Add row above</MenuItem>
            <MenuItem onSelect={() => chain().addRowAfter().run()}>Add row below</MenuItem>
            <MenuItem onSelect={() => chain().addColumnBefore().run()}>Add column left</MenuItem>
            <MenuItem onSelect={() => chain().addColumnAfter().run()}>Add column right</MenuItem>
            <MenuItem onSelect={() => chain().toggleHeaderRow().run()}>
              Header row on or off
            </MenuItem>
            <MenuSeparator />
            <MenuItem onSelect={() => chain().deleteRow().run()}>Delete row</MenuItem>
            <MenuItem onSelect={() => chain().deleteColumn().run()}>Delete column</MenuItem>
            <MenuItem tone="danger" onSelect={() => chain().deleteTable().run()}>
              Delete table
            </MenuItem>
          </Menu>
        ) : (
          <ToolButton
            label="Table"
            onClick={() => {
              chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
              // Every table of a paper has a caption; Enter goes on into the table.
              if (type === 'RESEARCH_PAPER') captionTable(editor)
            }}
          >
            <TableIcon className="size-4" />
          </ToolButton>
        )}
      </Group>

      {type === 'PRD' && (
        <Group>
          <ToolButton label="Add requirement" onClick={() => addRequirement(editor)}>
            <span className="text-small">+ Requirement</span>
          </ToolButton>
        </Group>
      )}

      {type === 'RESEARCH_PAPER' && (
        <Group>
          <ToolButton
            label="Cite a source"
            shortcut="@"
            disabled={state.codeBlock}
            onClick={onCite}
          >
            <span className="text-small font-medium">[1]</span>
          </ToolButton>
          <ToolButton label="Equation" shortcut="$$" disabled={state.codeBlock} onClick={onMath}>
            <span>∑</span>
          </ToolButton>
        </Group>
      )}

      {type === 'RESUME' && (
        <Group>
          <ToolButton label="Add a job, degree or project" onClick={() => addResumeEntry(editor)}>
            <span className="text-small">+ Entry</span>
          </ToolButton>
        </Group>
      )}

      <Group last>
        <ToolButton
          label="Undo"
          shortcut={`${MOD}+Z`}
          disabled={!state.canUndo}
          onClick={() => chain().undo().run()}
        >
          <UndoIcon className="size-4" />
        </ToolButton>
        <ToolButton
          label="Redo"
          shortcut={`${MOD}+Shift+Z`}
          disabled={!state.canRedo}
          onClick={() => chain().redo().run()}
        >
          <RedoIcon className="size-4" />
        </ToolButton>
      </Group>

      <LinkDialog
        open={linkOpen}
        initialUrl={linkOpen ? ((editor.getAttributes('link').href as string | undefined) ?? '') : ''}
        onClose={() => setLinkOpen(false)}
        onSubmit={applyLink}
      />
    </div>
  )
}

function Group({ children, last = false }: { children: ReactNode; last?: boolean }) {
  return (
    <div
      className={cn('flex items-center gap-0.5', !last && 'mr-1 border-r border-line pr-1')}
    >
      {children}
    </div>
  )
}

function toolButtonStyles(active = false) {
  return cn(
    'flex h-8 min-w-8 items-center justify-center rounded-chip px-1.5 text-ui transition-colors',
    'disabled:pointer-events-none disabled:opacity-40',
    // Teal for what is on at the cursor.
    active
      ? 'bg-sky-wash text-sky-deep'
      : 'text-ink-muted hover:bg-ink-strong/6 hover:text-ink-strong',
  )
}

interface ToolButtonProps {
  label: string
  shortcut?: string
  /** Toggle buttons only: whether the format is on at the cursor. */
  active?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}

function ToolButton({ label, shortcut, active, disabled, onClick, children }: ToolButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={shortcut ? `${label} (${shortcut})` : label}
      disabled={disabled}
      // Keep the text selection: the click must not move focus out of the editor.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={toolButtonStyles(active)}
    >
      {children}
    </button>
  )
}
