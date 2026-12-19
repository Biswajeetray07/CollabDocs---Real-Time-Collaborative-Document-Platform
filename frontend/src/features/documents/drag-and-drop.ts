import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent } from 'react'
import { useOptionalDocumentActions } from './document-actions-context'
import { canMoveInto, type Tree } from './tree'
import type { TreeItem } from './types'

/*
 * Drag and drop for moving folders and documents, with the browser's built-in drag and drop
 * (mouse only; touch and keyboard users have "Move to…"). Rows are drag sources; folders, the
 * sidebar's "Documents" heading (the root) and breadcrumbs are drop targets.
 *
 * The item being dragged is kept here rather than in the drag data, because the browser only
 * reveals drag data on drop, while targets must decide during the hover whether to accept it.
 */

const DRAG_TYPE = 'application/x-collabdocs-item'
/** How long to hover over a closed folder before it opens. */
const OPEN_DELAY_MS = 700

interface DragState {
  item: TreeItem | null
  /** Increases with every drag, so targets can tell a new drag from a stale one. */
  session: number
}

let state: DragState = { item: null, session: 0 }
const listeners = new Set<() => void>()

function setDragged(item: TreeItem | null) {
  state = { item, session: item ? state.session + 1 : state.session }
  // Re-render after the browser has taken the drag image: changing the dragged element during
  // dragstart itself can cancel the drag in some browsers.
  requestAnimationFrame(() => {
    for (const listener of listeners) listener()
  })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const getState = () => state
const getServerState = (): DragState => ({ item: null, session: 0 })

function useDragState(): DragState {
  return useSyncExternalStore(subscribe, getState, getServerState)
}

const sameItem = (a: TreeItem | null, b: TreeItem) =>
  a !== null && a.kind === b.kind && a.item.id === b.item.id

/**
 * Makes a row draggable (editors only). Spread `dragProps` on the row's link; `isDragging`
 * fades the row while it is being dragged.
 */
export function useDragSource(target: TreeItem) {
  const actions = useOptionalDocumentActions()
  const { item } = useDragState()

  if (!actions?.canEdit) return { isDragging: false, dragProps: {} }

  return {
    isDragging: sameItem(item, target),
    dragProps: {
      draggable: true,
      onDragStart: (event: DragEvent<HTMLElement>) => {
        event.dataTransfer.effectAllowed = 'move'
        // Firefox only starts a drag that carries data.
        event.dataTransfer.setData(DRAG_TYPE, target.item.id)
        setDragged(target)
      },
      onDragEnd: () => setDragged(null),
    },
  }
}

interface DropTargetOptions {
  tree: Tree | null
  /** Where a drop moves the item: a folder id, or null for the workspace root. */
  folderId: string | null
  /** Called after hovering for a moment, e.g. to open a closed folder. */
  onHoverOpen?: () => void
}

/**
 * Makes an element accept drops. Spread `dropProps` on it; `isOver` is true while an item that
 * may move here hovers over it (an item that may not gets the browser's "no" cursor instead).
 */
export function useDropTarget({ tree, folderId, onHoverOpen }: DropTargetOptions) {
  const actions = useOptionalDocumentActions()
  const drag = useDragState()
  // dragenter/dragleave also fire for children: count them, so leaving a child is not leaving.
  const depth = useRef(0)
  const depthSession = useRef(-1)
  const openTimer = useRef<number | undefined>(undefined)
  const [overSession, setOverSession] = useState<number | null>(null)

  useEffect(() => {
    const timer = openTimer
    return () => window.clearTimeout(timer.current)
  }, [])

  const accepts = (item: TreeItem | null): item is TreeItem =>
    item !== null && tree !== null && actions !== null && canMoveInto(tree, item, folderId)

  function leaveAll() {
    depth.current = 0
    window.clearTimeout(openTimer.current)
    setOverSession(null)
  }

  const dropProps = {
    onDragEnter: (event: DragEvent<HTMLElement>) => {
      const { item, session } = state
      if (!item) return
      // A drag that ended elsewhere (Esc, dropped outside) may have left the count off.
      if (depthSession.current !== session) {
        depthSession.current = session
        depth.current = 0
      }
      depth.current += 1
      if (depth.current === 1) {
        setOverSession(session)
        if (onHoverOpen) openTimer.current = window.setTimeout(onHoverOpen, OPEN_DELAY_MS)
      }
      if (accepts(item)) event.preventDefault()
    },
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!state.item) return
      if (accepts(state.item)) {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
      } else {
        event.dataTransfer.dropEffect = 'none'
      }
    },
    onDragLeave: () => {
      if (!state.item) return
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) leaveAll()
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      const { item } = state
      leaveAll()
      if (!accepts(item) || !actions) return
      event.preventDefault()
      setDragged(null)
      actions.moveTo(item, folderId)
    },
  }

  const isOver = drag.item !== null && overSession === drag.session && accepts(drag.item)
  return { dropProps, isOver }
}
