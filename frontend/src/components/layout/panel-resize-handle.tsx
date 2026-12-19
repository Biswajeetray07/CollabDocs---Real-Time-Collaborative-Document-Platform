import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { clampPanelWidth, PANEL_MAX_WIDTH, PANEL_MIN_WIDTH } from './panels'

/** Arrow keys move the edge by this much. */
const KEY_STEP_PX = 16

interface PanelResizeHandleProps {
  /** The panel's width now (px). */
  width: number
  /** While dragging: the width to show (no re-render of the page on every move). */
  onPreview: (width: number) => void
  /** Dragging ended, or a key was pressed: the width to keep. */
  onCommit: (width: number) => void
}

/**
 * The left edge of the side panel area (large screens): drag it, or focus it and use the arrow
 * keys, to make the panel wider or narrower.
 */
export function PanelResizeHandle({ width, onPreview, onCommit }: PanelResizeHandleProps) {
  const dragRef = useRef<{ startX: number; startWidth: number; width: number } | null>(null)

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { startX: event.clientX, startWidth: width, width }
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag) return
    // The panel is on the right: moving the edge left makes it wider.
    drag.width = clampPanelWidth(drag.startWidth + drag.startX - event.clientX)
    onPreview(drag.width)
  }

  function handlePointerUp() {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    onCommit(drag.width)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const change =
      event.key === 'ArrowLeft'
        ? KEY_STEP_PX
        : event.key === 'ArrowRight'
          ? -KEY_STEP_PX
          : event.key === 'Home'
            ? PANEL_MAX_WIDTH - width
            : event.key === 'End'
              ? PANEL_MIN_WIDTH - width
              : 0
    if (change === 0) return
    event.preventDefault()
    onCommit(clampPanelWidth(width + change))
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the side panel"
      aria-valuemin={PANEL_MIN_WIDTH}
      aria-valuemax={PANEL_MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
      className="group absolute inset-y-0 left-0 z-10 hidden w-2 cursor-col-resize touch-none focus-visible:outline-none lg:block"
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-0.5 bg-transparent transition-colors group-hover:bg-sky group-focus-visible:bg-sky group-active:bg-sky"
      />
    </div>
  )
}
