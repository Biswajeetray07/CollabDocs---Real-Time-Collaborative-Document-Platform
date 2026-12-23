import { useCallback } from 'react'
import { NodeResizer, type Node, type NodeProps } from '@xyflow/react'
import { cn } from '@/lib/cn'
import { useBoard } from '../board-context'
import { colorInfo } from '../colors'
import type { Box } from '../layout'
import {
  MAX_TITLE_LENGTH,
  MIN_SECTION_HEIGHT,
  MIN_SECTION_WIDTH,
  type Section,
} from '../model'
import { BoardMenu, ColorButtons } from './board-menu'
import { BoardTextEditor } from './board-text-editor'

/** `done` and `total` count the topics lying on the section. */
export type SectionNodeType = Node<{ section: Section; done: number; total: number }, 'section'>

/** A titled area behind the boxes. What lies on it moves along with it. */
export function SectionNode({ id, data, selected }: NodeProps<SectionNodeType>) {
  const { store, editingId, stopEditing } = useBoard()
  const { section, done, total } = data
  const editing = store !== null && editingId === id

  // Must stay the same function: a new one would break off the resizing under way.
  const handleResizeEnd = useCallback(
    (_event: unknown, { x, y, width, height }: Box) => store?.place([{ id, x, y, width, height }]),
    [store, id],
  )

  return (
    <div
      className={cn(
        'size-full rounded-panel ring-1 transition-colors',
        colorInfo[section.color].section,
        selected && 'outline-2 outline-offset-1 outline-sky',
      )}
    >
      <div className="flex items-baseline gap-2 px-4 py-3">
        {editing ? (
          <BoardTextEditor
            label="Section title"
            maxLength={MAX_TITLE_LENGTH}
            value={section.title}
            onChange={(title) => store.update(id, { title })}
            onDone={() => stopEditing(id)}
            className="min-w-0 flex-1 font-display text-subheading font-medium"
          />
        ) : (
          <p
            className={cn(
              'truncate font-display text-subheading font-medium',
              !section.title && 'opacity-60',
            )}
          >
            {section.title || 'Untitled section'}
          </p>
        )}
        {total > 0 && (
          <p className="shrink-0 text-small font-medium">
            <span aria-hidden="true">
              · {done}/{total}
            </span>
            <span className="sr-only">
              {done} of {total} done
            </span>
          </p>
        )}
      </div>

      {store && !editing && (
        <>
          <NodeResizer
            isVisible={selected}
            minWidth={MIN_SECTION_WIDTH}
            minHeight={MIN_SECTION_HEIGHT}
            onResizeEnd={handleResizeEnd}
            handleClassName="size-3 rounded-full border-2 border-canvas bg-sky"
            // Easier to grab than the line looks.
            lineClassName="border-sky after:absolute after:-inset-1.5 after:content-['']"
          />
          <BoardMenu onDelete={() => store.remove([id])}>
            <ColorButtons color={section.color} onChange={(color) => store.update(id, { color })} />
          </BoardMenu>
        </>
      )}
    </div>
  )
}
