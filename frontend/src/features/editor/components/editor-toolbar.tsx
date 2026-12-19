import { useState, type ReactNode } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import {
  BulletListIcon,
  CodeBlockIcon,
  DividerIcon,
  LinkIcon,
  OrderedListIcon,
  QuoteIcon,
  RedoIcon,
  TaskListIcon,
  UndoIcon,
} from '@/components/icons'
import { cn } from '@/lib/cn'
import { LinkDialog } from './link-dialog'

const MOD =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl'

/** Formatting buttons. Each shows its state at the cursor and its keyboard shortcut. */
export function EditorToolbar({ editor }: { editor: Editor }) {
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
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  })

  const chain = () => editor.chain().focus()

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
          <span className="font-mono text-caption">H1</span>
        </ToolButton>
        <ToolButton
          label="Heading 2"
          shortcut={`${MOD}+Alt+2`}
          active={state.h2}
          onClick={() => chain().toggleHeading({ level: 2 }).run()}
        >
          <span className="font-mono text-caption">H2</span>
        </ToolButton>
        <ToolButton
          label="Heading 3"
          shortcut={`${MOD}+Alt+3`}
          active={state.h3}
          onClick={() => chain().toggleHeading({ level: 3 }).run()}
        >
          <span className="font-mono text-caption">H3</span>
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
          <span className="font-display italic">I</span>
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
      </Group>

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
      className={cn('flex items-center gap-0.5', !last && 'mr-1 border-r border-line-soft pr-1')}
    >
      {children}
    </div>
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
      className={cn(
        'flex h-8 min-w-8 items-center justify-center rounded-chip px-1.5 text-ui transition-colors',
        'disabled:pointer-events-none disabled:opacity-40',
        active
          ? 'bg-grey-wash text-ink-strong'
          : 'text-ink-muted hover:bg-surface-soft hover:text-ink-strong',
      )}
    >
      {children}
    </button>
  )
}
