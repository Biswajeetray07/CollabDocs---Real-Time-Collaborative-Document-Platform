import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { CheckIcon, DetailsIcon, MainTopicIcon, SubtopicIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { useBoard } from '../board-context'
import { TOPIC_MIN_HEIGHT, TOPIC_WIDTH } from '../layout'
import { MAX_TITLE_LENGTH, SIDES, type Side, type Topic } from '../model'
import { statusInfo } from '../status'
import { BoardMenu } from './board-menu'
import { BoardTextEditor } from './board-text-editor'
import { StatusButtons } from './status-buttons'

export type TopicNodeType = Node<{ topic: Topic }, 'topic'>

const positions: Record<Side, Position> = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left,
}

/** One box on the board. */
export function TopicNode({ id, data, selected }: NodeProps<TopicNodeType>) {
  const { store, editingId, stopEditing } = useBoard()
  const { topic } = data
  const main = topic.kind === 'MAIN'
  const status = statusInfo[topic.status]
  const editing = store !== null && editingId === id
  const hasDetails = topic.description.trim() !== '' || topic.links.length > 0

  return (
    <div
      style={{ width: TOPIC_WIDTH[topic.kind], minHeight: TOPIC_MIN_HEIGHT[topic.kind] }}
      className={cn(
        'group relative flex items-center justify-center text-center transition-colors',
        main
          ? 'rounded-panel px-5 py-3 text-ui font-semibold shadow-popover ring-2'
          : 'rounded-card px-4 py-2.5 text-small font-medium ring-1',
        main ? status.main : status.sub,
        selected && 'outline-2 outline-offset-3 outline-sky',
      )}
    >
      {topic.status === 'DONE' && (
        <span className="absolute -top-2 -right-2 flex size-5 items-center justify-center rounded-full bg-cyan-deep text-white">
          <CheckIcon className="size-3.5" />
        </span>
      )}
      {hasDetails && (
        <span title="Has a description or links" className="absolute right-1 bottom-1 opacity-70">
          <DetailsIcon className="size-3" />
          <span className="sr-only">Has a description or links</span>
        </span>
      )}

      {editing ? (
        <BoardTextEditor
          label="Topic title"
          maxLength={MAX_TITLE_LENGTH}
          value={topic.title}
          onChange={(title) => store.update(id, { title })}
          onDone={() => stopEditing(id)}
          className="w-full text-center"
        />
      ) : (
        <span className={cn('min-w-0 wrap-anywhere', !topic.title && 'font-normal opacity-60')}>
          {topic.title || 'Untitled topic'}
        </span>
      )}
      <span className="sr-only">({status.label})</span>

      {/* Lines start and end at these dots; they show when the mouse is over the box. */}
      {SIDES.map((side) => (
        <Handle
          key={side}
          id={side}
          type="source"
          position={positions[side]}
          isConnectable={store !== null}
          className={cn(
            "size-3 rounded-full border-2 border-canvas bg-sky transition-opacity after:absolute after:-inset-1.5 after:content-['']",
            store && selected ? 'opacity-100' : 'opacity-0',
            store && 'group-hover:opacity-100',
          )}
        />
      ))}

      {store && !editing && (
        <BoardMenu onDelete={() => store.remove([id])}>
          <StatusButtons
            compact
            status={topic.status}
            onChange={(next) => store.update(id, { status: next })}
          />
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
          <IconButton
            size="sm"
            label={main ? 'Make it a subtopic' : 'Make it a main topic'}
            onClick={() => store.update(id, { kind: main ? 'SUB' : 'MAIN' })}
          >
            {main ? <SubtopicIcon className="size-4" /> : <MainTopicIcon className="size-4" />}
          </IconButton>
        </BoardMenu>
      )}
    </div>
  )
}
