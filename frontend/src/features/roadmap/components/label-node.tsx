import type { Node, NodeProps } from '@xyflow/react'
import { cn } from '@/lib/cn'
import { useBoard } from '../board-context'
import { MAX_LABEL_LENGTH, type Label, type LabelSize } from '../model'
import { BoardMenu } from './board-menu'
import { BoardTextEditor } from './board-text-editor'

export type LabelNodeType = Node<{ label: Label }, 'label'>

const sizes: { size: LabelSize; name: string }[] = [
  { size: 'NORMAL', name: 'Text' },
  { size: 'HEADING', name: 'Heading' },
]

/** Plain text on the board, without a box. */
export function LabelNode({ id, data, selected }: NodeProps<LabelNodeType>) {
  const { store, editingId, stopEditing } = useBoard()
  const { label } = data
  const editing = store !== null && editingId === id

  return (
    <div
      className={cn(
        'w-max max-w-120 rounded-chip px-2 py-1 text-ink-strong',
        label.size === 'HEADING' ? 'font-display text-title font-medium' : 'text-body-lg',
        selected && 'outline-2 outline-sky',
      )}
    >
      {editing ? (
        <BoardTextEditor
          label="Type something"
          maxLength={MAX_LABEL_LENGTH}
          value={label.text}
          onChange={(text) => store.update(id, { text })}
          onDone={() => {
            stopEditing(id)
            // Without text there would be nothing to see.
            if (!label.text.trim()) store.remove([id])
          }}
          className="block max-w-full"
        />
      ) : (
        <p className={cn('wrap-anywhere', !label.text && 'opacity-50')}>{label.text || 'Text'}</p>
      )}

      {store && !editing && (
        <BoardMenu onDelete={() => store.remove([id])}>
          <div role="group" aria-label="Text size" className="flex items-center">
            {sizes.map(({ size, name }) => (
              <button
                key={size}
                type="button"
                aria-pressed={label.size === size}
                onClick={() => store.update(id, { size })}
                className={cn(
                  'h-8 rounded-full px-3 text-small transition-colors',
                  label.size === size
                    ? 'bg-surface-soft font-medium text-ink-strong'
                    : 'text-ink-muted hover:bg-surface-soft',
                )}
              >
                {name}
              </button>
            ))}
          </div>
        </BoardMenu>
      )}
    </div>
  )
}
