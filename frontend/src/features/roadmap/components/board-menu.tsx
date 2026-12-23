import type { ReactNode } from 'react'
import { NodeToolbar } from '@xyflow/react'
import { TrashIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { colorInfo } from '../colors'
import { BOARD_COLORS, type BoardColor } from '../model'

/** The small menu above something on the board while it is the only thing selected. */
export function BoardMenu({ children, onDelete }: { children: ReactNode; onDelete: () => void }) {
  return (
    <NodeToolbar
      offset={14}
      // The menu is not the box: its clicks must not open or edit it.
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      className="nodrag nopan flex items-center rounded-full bg-canvas p-1 shadow-popover ring-1 ring-line"
    >
      {children}
      <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
      <IconButton size="sm" label="Delete" onClick={onDelete}>
        <TrashIcon className="size-4" />
      </IconButton>
    </NodeToolbar>
  )
}

export function ColorButtons({
  color,
  onChange,
}: {
  color: BoardColor
  onChange: (color: BoardColor) => void
}) {
  return (
    <div role="group" aria-label="Colour" className="flex items-center">
      {BOARD_COLORS.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === color}
          aria-label={colorInfo[option].label}
          title={colorInfo[option].label}
          onClick={() => onChange(option)}
          className="flex size-8 items-center justify-center rounded-full transition-colors hover:bg-surface-soft"
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-3.5 rounded-full',
              colorInfo[option].dot,
              option === color && 'ring-2 ring-ink-strong ring-offset-2 ring-offset-canvas',
            )}
          />
        </button>
      ))}
    </div>
  )
}
