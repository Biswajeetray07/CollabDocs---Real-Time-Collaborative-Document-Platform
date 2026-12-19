import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { CommentIcon, PlusIcon, SparkleIcon } from '@/components/icons'
import { useToast } from '@/components/ui/toast-context'
import { cn } from '@/lib/cn'
import { createAnchor, quoteOf, type TextRange } from '../editor/anchors'
import { DRAFT_ID, type CommentUiStore } from '../editor/comment-ui-store'

interface Spot {
  range: TextRange
  /** Distance from the top of the paper. */
  top: number
}

/** A bubble in the right margin: the conversations whose text starts on that line. */
interface Marker {
  top: number
  /** In the order of their text. */
  ids: string[]
  active: boolean
}

interface CommentAffordancesProps {
  editor: Editor
  store: CommentUiStore
  /** Show the ways to start a comment (the bubbles are shown to everyone). */
  canComment: boolean
  /** Adds an "Ask AI" button beside selected text (under the comment button). */
  onAskAi?: () => void
}

/** Room for one selection button and the gap below it. */
const SELECTION_BUTTON_STEP = 34

/**
 * Comments on the text, inside the editor's paper (positioned), over it:
 * - a bubble in the right margin of each line with conversations (click: open them);
 * - if you may comment, a button beside selected text and a "+" in the left margin of the line
 *   under the pointer. Ctrl/⌘ + Alt + M comments on the selection;
 * - with onAskAi, an "Ask AI" button beside selected text, for everyone.
 */
export function CommentAffordances({ editor, store, canComment, onAskAi }: CommentAffordancesProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [line, setLine] = useState<Spot | null>(null)
  const [selection, setSelection] = useState<Spot | null>(null)
  const [markers, setMarkers] = useState<Marker[]>([])
  const toast = useToast()

  // Bubbles follow the text: after edits (theirs or yours), resizes and new conversations.
  useEffect(() => {
    const view = editor.view
    let frame = 0
    const measure = () => {
      frame = 0
      const root = rootRef.current
      if (!root) return
      const next = measureMarkers(view, root, store)
      setMarkers((current) => (sameMarkers(current, next) ? current : next))
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    const stopLayout = store.onLayout(schedule)
    const stopStore = store.subscribe(schedule)
    const resize = new ResizeObserver(schedule)
    resize.observe(view.dom)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      stopLayout()
      stopStore()
      resize.disconnect()
    }
  }, [editor, store])

  // The selected text, from the page's own selection: it works when the editor is read-only too.
  const tracksSelection = canComment || onAskAi !== undefined
  useEffect(() => {
    if (!tracksSelection) return
    const view = editor.view
    const update = () => {
      const root = rootRef.current
      const next = root ? selectedSpot(view, root) : null
      setSelection((current) => (sameSpot(current, next) ? current : next))
    }
    document.addEventListener('selectionchange', update)
    window.addEventListener('resize', update)
    return () => {
      document.removeEventListener('selectionchange', update)
      window.removeEventListener('resize', update)
    }
  }, [editor, tracksSelection])

  // The line under the pointer (checked once per frame), anywhere across the paper's width.
  useEffect(() => {
    if (!canComment) return
    const view = editor.view
    const paper = rootRef.current?.parentElement
    if (!paper) return
    let frame = 0
    let pointer: { x: number; y: number } | null = null

    const measure = () => {
      frame = 0
      const root = rootRef.current
      if (!pointer || !root) return
      const next = lineSpot(view, root, pointer)
      setLine((current) => (sameSpot(current, next) ? current : next))
    }
    const onMove = (event: MouseEvent) => {
      pointer = { x: event.clientX, y: event.clientY }
      if (!frame) frame = requestAnimationFrame(measure)
    }
    const hide = () => {
      pointer = null
      setLine(null)
    }

    paper.addEventListener('mousemove', onMove)
    paper.addEventListener('mouseleave', hide)
    // Typing moves the text under a resting pointer.
    view.dom.addEventListener('keydown', hide)
    return () => {
      cancelAnimationFrame(frame)
      paper.removeEventListener('mousemove', onMove)
      paper.removeEventListener('mouseleave', hide)
      view.dom.removeEventListener('keydown', hide)
    }
  }, [editor, canComment])

  function start(range: TextRange) {
    const state = editor.state
    const anchor = createAnchor(state, range)
    const quote = quoteOf(state, range)
    if (!anchor || quote === '') {
      toast.error('Could not comment on this text', 'Try again in a moment.')
      return
    }
    store.startDraft({ anchor, quote })
    setLine(null)
    setSelection(null)
  }

  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!canComment || !selection) return
    event.preventDefault()
    start(selection.range)
  })
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.altKey && event.code === 'KeyM') onShortcut(event)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  // The selection buttons win the right margin on their lines: comment first, then Ask AI.
  const shownSelection = tracksSelection ? selection : null
  const askTop = shownSelection && shownSelection.top + (canComment ? SELECTION_BUTTON_STEP : 0)
  const shownMarkers = shownSelection
    ? markers.filter(
        (marker) =>
          marker.top < shownSelection.top - 26 || marker.top > (askTop ?? shownSelection.top) + 26,
      )
    : markers

  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-0">
      {shownMarkers.map((marker) => (
        <button
          key={marker.top}
          type="button"
          aria-label={
            marker.ids.length === 1
              ? 'Open the comment on this line'
              : `Open the ${marker.ids.length} comments on this line`
          }
          title={marker.ids.length === 1 ? '1 comment' : `${marker.ids.length} comments`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => store.focusThread(marker.ids[0])}
          style={{ top: marker.top }}
          className={cn(
            'pointer-events-auto absolute right-0 inline-flex size-6 items-center justify-center rounded-full font-mono text-micro font-semibold ring-1 sm:right-2',
            marker.active
              ? 'bg-amber-line text-amber-deep ring-amber'
              : 'bg-amber-wash text-amber-deep ring-amber-line hover:bg-amber-line',
          )}
        >
          {marker.ids.length > 1 ? marker.ids.length : <CommentIcon className="size-3.5" />}
        </button>
      ))}
      {canComment && line && (
        <button
          type="button"
          aria-label="Comment on this line"
          title="Comment on this line"
          // Keeps the editor's caret and selection where they are.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => start(line.range)}
          style={{ top: line.top }}
          className="pointer-events-auto absolute left-0 inline-flex size-6 items-center justify-center rounded-full bg-canvas text-ink-muted shadow-button ring-1 ring-line hover:bg-amber-wash hover:text-amber-deep sm:left-2"
        >
          <PlusIcon className="size-3.5" />
        </button>
      )}
      {canComment && shownSelection && (
        <button
          type="button"
          aria-label="Comment on the selected text"
          title="Comment on the selected text"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => start(shownSelection.range)}
          style={{ top: shownSelection.top }}
          className="pointer-events-auto absolute right-0 inline-flex size-7 items-center justify-center rounded-full bg-primary text-white shadow-button hover:bg-primary-hover sm:right-1.5"
        >
          <CommentIcon className="size-4" />
        </button>
      )}
      {onAskAi && shownSelection && askTop !== null && (
        <button
          type="button"
          aria-label="Ask AI about the selected text"
          title="Ask AI about the selected text"
          // Keeps the selection: the assistant works on it.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setSelection(null)
            onAskAi()
          }}
          style={{ top: askTop }}
          className="pointer-events-auto absolute right-0 inline-flex size-7 items-center justify-center rounded-full bg-sky-wash text-sky-deep shadow-button ring-1 ring-sky-line hover:bg-sky-line sm:right-1.5"
        >
          <SparkleIcon className="size-4" />
        </button>
      )}
    </div>
  )
}

/** One bubble per line holding the start of open conversations' text. */
function measureMarkers(view: EditorView, root: HTMLElement, store: CommentUiStore): Marker[] {
  const { ranges, activeId } = store.getSnapshot()
  if (ranges.size === 0) return []
  const rootTop = root.getBoundingClientRect().top
  const lines = new Map<number, { top: number; items: { id: string; from: number }[] }>()
  for (const [id, range] of ranges) {
    if (id === DRAFT_ID) continue
    let coords: { top: number; bottom: number }
    try {
      coords = view.coordsAtPos(range.from)
    } catch {
      continue
    }
    // Centred on the line (the bubble is 24px tall).
    const top = Math.round(coords.top - rootTop + (coords.bottom - coords.top - 24) / 2)
    const lineItems = lines.get(top) ?? { top, items: [] }
    lineItems.items.push({ id, from: range.from })
    lines.set(top, lineItems)
  }
  return [...lines.values()]
    .sort((a, b) => a.top - b.top)
    .map(({ top, items }) => {
      const ids = items.sort((a, b) => a.from - b.from).map((item) => item.id)
      return { top, ids, active: activeId !== null && ids.includes(activeId) }
    })
}

function sameMarkers(a: Marker[], b: Marker[]) {
  return (
    a.length === b.length &&
    a.every(
      (marker, i) =>
        marker.top === b[i].top &&
        marker.active === b[i].active &&
        marker.ids.length === b[i].ids.length &&
        marker.ids.every((id, j) => id === b[i].ids[j]),
    )
  )
}

function sameSpot(a: Spot | null, b: Spot | null) {
  if (!a || !b) return a === b
  return a.range.from === b.range.from && a.range.to === b.range.to && a.top === b.top
}

/** The selected text in the editor, if any (not just spaces). */
function selectedSpot(view: EditorView, root: HTMLElement): Spot | null {
  const selected = document.getSelection()
  if (!selected || selected.rangeCount === 0 || selected.isCollapsed) return null
  const domRange = selected.getRangeAt(0)
  if (!view.dom.contains(domRange.commonAncestorContainer)) return null
  let from: number
  let to: number
  try {
    from = view.posAtDOM(domRange.startContainer, domRange.startOffset)
    to = view.posAtDOM(domRange.endContainer, domRange.endOffset)
  } catch {
    return null
  }
  if (from > to) [from, to] = [to, from]
  if (from === to || view.state.doc.textBetween(from, to, ' ', ' ').trim() === '') return null
  const rect = domRange.getBoundingClientRect()
  return { range: { from, to }, top: Math.max(0, rect.top - root.getBoundingClientRect().top - 2) }
}

/** The line at the pointer: a paragraph, heading or list item's text, or one line of code. */
function lineSpot(view: EditorView, root: HTMLElement, pointer: { x: number; y: number }) {
  const bounds = view.dom.getBoundingClientRect()
  if (pointer.y < bounds.top || pointer.y > bounds.bottom) return null
  // From the margins too: measured as if over the text at that height.
  const left = Math.min(Math.max(pointer.x, bounds.left + 2), bounds.right - 2)
  const found = view.posAtCoords({ left, top: pointer.y })
  if (!found) return null
  const range = lineAt(view.state, found.pos)
  if (!range) return null
  let coords: { top: number; bottom: number }
  try {
    coords = view.coordsAtPos(range.from)
  } catch {
    return null
  }
  const rootTop = root.getBoundingClientRect().top
  // Centred on the line's first row (the button is 24px tall).
  const top = coords.top - rootTop + (coords.bottom - coords.top - 24) / 2
  return { range, top: Math.round(top) }
}

function lineAt(state: EditorState, pos: number): TextRange | null {
  const $pos = state.doc.resolve(pos)
  let depth = $pos.depth
  while (depth > 0 && !$pos.node(depth).isTextblock) depth -= 1
  const block = $pos.node(depth)
  if (!block.isTextblock) return null

  const start = $pos.start(depth)
  let from = start
  let to = $pos.end(depth)
  if (block.type.spec.code) {
    // A code block is commented on line by line.
    const text = block.textContent
    const offset = pos - start
    from = start + text.lastIndexOf('\n', offset - 1) + 1
    const end = text.indexOf('\n', offset)
    to = start + (end === -1 ? text.length : end)
  }
  if (from >= to || state.doc.textBetween(from, to, ' ', ' ').trim() === '') return null
  return { from, to }
}
