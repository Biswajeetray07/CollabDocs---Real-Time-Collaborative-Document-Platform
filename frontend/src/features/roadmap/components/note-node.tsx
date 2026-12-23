import type { Node, NodeProps } from '@xyflow/react'
import { cn } from '@/lib/cn'
import { useBoard } from '../board-context'
import { colorInfo } from '../colors'
import { NOTE_SIZE } from '../layout'
import { MAX_NOTE_LENGTH, type Note } from '../model'
import { BoardMenu, ColorButtons } from './board-menu'
import { BoardTextEditor } from './board-text-editor'

export type NoteNodeType = Node<{ note: Note }, 'note'>

/** A sticky note. */
export function NoteNode({ id, data, selected }: NodeProps<NoteNodeType>) {
  const { store, editingId, stopEditing } = useBoard()
  const { note } = data
  const editing = store !== null && editingId === id

  return (
    <div
      style={{ width: NOTE_SIZE, minHeight: NOTE_SIZE }}
      className={cn(
        'rounded-chip p-4 text-ui shadow-popover transition-colors',
        colorInfo[note.color].note,
        selected && 'outline-2 outline-offset-3 outline-sky',
      )}
    >
      {editing ? (
        <BoardTextEditor
          label="Write a note"
          multiline
          maxLength={MAX_NOTE_LENGTH}
          value={note.text}
          onChange={(text) => store.update(id, { text })}
          onDone={() => stopEditing(id)}
          className="block w-full"
        />
      ) : (
        <p className={cn('wrap-anywhere whitespace-pre-wrap', !note.text && 'opacity-60')}>
          {note.text || 'Empty note'}
        </p>
      )}

      {store && !editing && (
        <BoardMenu onDelete={() => store.remove([id])}>
          <ColorButtons color={note.color} onChange={(color) => store.update(id, { color })} />
        </BoardMenu>
      )}
    </div>
  )
}
