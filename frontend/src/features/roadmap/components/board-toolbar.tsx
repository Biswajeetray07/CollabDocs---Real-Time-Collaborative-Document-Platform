import type { ReactNode } from 'react'
import { Panel, useReactFlow } from '@xyflow/react'
import {
  FitIcon,
  MainTopicIcon,
  MinusIcon,
  NoteIcon,
  PlusIcon,
  PointerIcon,
  RedoIcon,
  SectionIcon,
  SubtopicIcon,
  TextIcon,
  TidyIcon,
  UndoIcon,
} from '@/components/icons'
import { IconButton } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { shortcutLabel } from '@/lib/platform'

/** What a click on the board does: select and move, or place something new. */
export type BoardTool = 'select' | 'main' | 'sub' | 'note' | 'text' | 'section'

const bar = 'flex items-center gap-0.5 rounded-full bg-canvas p-1 shadow-popover ring-1 ring-line'

interface BoardToolbarProps {
  tool: BoardTool
  onTool: (tool: BoardTool) => void
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  canTidy: boolean
  onTidy: () => void
}

/** The floating tools at the bottom of the board. */
export function BoardToolbar({
  tool,
  onTool,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  canTidy,
  onTidy,
}: BoardToolbarProps) {
  return (
    <Panel position="bottom-center" className={cn(bar, 'w-max')}>
      <ToolButton
        label="Select and move"
        active={tool === 'select'}
        onClick={() => onTool('select')}
        icon={<PointerIcon className="size-4" />}
      />
      <ToolButton
        label="Add a main topic: then click on the board"
        text="Topic"
        active={tool === 'main'}
        onClick={() => onTool('main')}
        icon={<MainTopicIcon className="size-4" />}
      />
      <ToolButton
        label="Add a subtopic: then click on the board"
        text="Subtopic"
        active={tool === 'sub'}
        onClick={() => onTool('sub')}
        icon={<SubtopicIcon className="size-4" />}
      />
      <ToolButton
        label="Add a sticky note: then click on the board"
        text="Note"
        active={tool === 'note'}
        onClick={() => onTool('note')}
        icon={<NoteIcon className="size-4" />}
      />
      <ToolButton
        label="Add text: then click on the board"
        text="Text"
        active={tool === 'text'}
        onClick={() => onTool('text')}
        icon={<TextIcon className="size-4" />}
      />
      <ToolButton
        label="Add a section: then click on the board"
        text="Section"
        active={tool === 'section'}
        onClick={() => onTool('section')}
        icon={<SectionIcon className="size-4" />}
      />
      <Divider />
      <IconButton
        size="sm"
        label={`Undo (${shortcutLabel('Z')})`}
        disabled={!canUndo}
        onClick={onUndo}
      >
        <UndoIcon className="size-4" />
      </IconButton>
      <IconButton
        size="sm"
        label={`Redo (${shortcutLabel('Z', { shift: true })})`}
        disabled={!canRedo}
        onClick={onRedo}
      >
        <RedoIcon className="size-4" />
      </IconButton>
      <Divider />
      <ToolButton
        label="Tidy up: line the boxes up"
        text="Tidy up"
        disabled={!canTidy}
        onClick={onTidy}
        icon={<TidyIcon className="size-4" />}
      />
    </Panel>
  )
}

/** Zoom buttons, for everyone (phones pinch instead). */
export function ZoomButtons() {
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  return (
    <Panel position="top-left" className={cn(bar, 'max-sm:hidden')}>
      <IconButton size="sm" label="Zoom out" onClick={() => void zoomOut({ duration: 150 })}>
        <MinusIcon className="size-4" />
      </IconButton>
      <IconButton size="sm" label="Zoom in" onClick={() => void zoomIn({ duration: 150 })}>
        <PlusIcon className="size-4" />
      </IconButton>
      <IconButton
        size="sm"
        label="Show the whole roadmap"
        onClick={() => void fitView({ padding: '10%', maxZoom: 1, duration: 300 })}
      >
        <FitIcon className="size-4" />
      </IconButton>
    </Panel>
  )
}

function ToolButton({
  label,
  text,
  icon,
  active,
  disabled,
  onClick,
}: {
  label: string
  /** Shown beside the icon where the board is wide enough. */
  text?: string
  icon: ReactNode
  /** For the tools that stay on. */
  active?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-full px-2 text-small font-medium whitespace-nowrap transition-colors disabled:opacity-50',
        active ? 'bg-primary text-on-primary' : 'text-ink hover:bg-surface-soft',
      )}
    >
      {icon}
      {text && <span className="hidden pr-1 @3xl:inline">{text}</span>}
    </button>
  )
}

function Divider() {
  return <span aria-hidden="true" className="h-5 w-px bg-line @md:mx-1" />
}
