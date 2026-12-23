import { BaseEdge, EdgeToolbar, getBezierPath, type Edge, type EdgeProps } from '@xyflow/react'
import { TrashIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/button'
import { useBoard } from '../board-context'
import type { Connection } from '../model'

/** `dashed`: a line to a subtopic. The main line is solid. */
export type ConnectionEdgeType = Edge<{ connection: Connection; dashed: boolean }, 'connection'>

/** One line between two boxes; selected, it offers a delete button in its middle. */
export function ConnectionEdge({
  id,
  data,
  selected,
  sourceX,
  sourceY,
  sourcePosition,
  targetX,
  targetY,
  targetPosition,
}: EdgeProps<ConnectionEdgeType>) {
  const { store } = useBoard()
  const [path, middleX, middleY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  })

  return (
    <>
      <BaseEdge
        path={path}
        interactionWidth={24}
        style={
          data?.dashed
            ? { strokeWidth: 2, strokeDasharray: '1 7', strokeLinecap: 'round' }
            : { strokeWidth: 3 }
        }
      />
      {store && selected && (
        <EdgeToolbar
          edgeId={id}
          x={middleX}
          y={middleY}
          onClick={(event) => event.stopPropagation()}
          className="nodrag nopan rounded-full bg-canvas shadow-popover ring-1 ring-line"
        >
          <IconButton size="sm" label="Delete line" onClick={() => store.remove([id])}>
            <TrashIcon className="size-4" />
          </IconButton>
        </EdgeToolbar>
      )}
    </>
  )
}
