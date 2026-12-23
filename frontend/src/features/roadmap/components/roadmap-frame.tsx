import { useState, type ReactNode } from 'react'
import { CollapseIcon, ExpandIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import type { BoardPresence } from '../board-presence'
import type { Board } from '../model'
import type { RoadmapStore } from '../roadmap-store'
import { RoadmapCanvas } from './roadmap-canvas'
import { RoadmapProgress } from './roadmap-progress'

interface RoadmapFrameProps {
  /** The live document, which the assistant reads and adds to. Not given for an old version. */
  documentId?: string
  board: Board
  /** null: read-only. */
  store: RoadmapStore | null
  /** What the others are doing on the board. Not given for an old version. */
  presence?: BoardPresence
  canUndo?: boolean
  canRedo?: boolean
  /** At the right of the top strip: who is here, saved or not. */
  children?: ReactNode
}

/** The board's card: progress and session in a strip on top, the board filling the rest. */
export function RoadmapFrame({
  documentId,
  board,
  store,
  presence,
  canUndo = false,
  canRedo = false,
  children,
}: RoadmapFrameProps) {
  const [fullScreen, setFullScreen] = useState(false)

  return (
    <div
      className={cn(
        'flex flex-col overflow-hidden bg-canvas',
        fullScreen
          ? 'fixed inset-0 z-40'
          : // The rest of the window under the top bar and the title.
            'h-[calc(100svh-11.5rem)] min-h-112 rounded-panel border border-line-soft',
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line-soft px-3 py-2 sm:px-4">
        <RoadmapProgress topics={board.topics} />
        <div className="ml-auto flex items-center gap-3">
          {children}
          <IconButton
            size="sm"
            label={fullScreen ? 'Leave full screen (Esc)' : 'Full screen'}
            onClick={() => setFullScreen(!fullScreen)}
          >
            {fullScreen ? <CollapseIcon className="size-4" /> : <ExpandIcon className="size-4" />}
          </IconButton>
        </div>
      </div>
      <RoadmapCanvas
        documentId={documentId}
        board={board}
        store={store}
        presence={presence}
        canUndo={canUndo}
        canRedo={canRedo}
        onEscape={() => setFullScreen(false)}
      />
    </div>
  )
}
