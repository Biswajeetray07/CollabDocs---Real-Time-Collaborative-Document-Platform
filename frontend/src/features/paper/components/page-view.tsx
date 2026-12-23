import { useEffect, useRef, useState } from 'react'
import type { Editor, JSONContent } from '@tiptap/react'
import { Spinner } from '@/components/ui/spinner'

/** How long after a change the pages are laid out again. */
const REDRAW_MS = 500

interface PageViewProps {
  editor: Editor
  /** Lays the text out on its pages. Pass the same function until something beside it changes. */
  makePages: (content: JSONContent) => Promise<HTMLElement[]>
  /** What to say about this many pages; the number alone without it. */
  describe?: (count: number) => string
}

/** The document on its pages, as its PDF will be. Follows what others write meanwhile. */
export function PageView({ editor, makePages, describe }: PageViewProps) {
  const frame = useRef<HTMLDivElement>(null)
  const sheets = useRef<HTMLDivElement>(null)
  const [count, setCount] = useState(0)

  useEffect(() => {
    let isCurrent = true
    let timer: number | undefined

    async function draw() {
      const pages = await makePages(editor.getJSON())
      if (!isCurrent) return
      sheets.current?.replaceChildren(...pages)
      setCount(pages.length)
    }
    const redraw = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void draw(), REDRAW_MS)
    }

    void draw()
    editor.on('update', redraw)
    return () => {
      isCurrent = false
      window.clearTimeout(timer)
      editor.off('update', redraw)
    }
  }, [editor, makePages])

  // Pages keep their real size; where there is less room, all of them are shown smaller.
  useEffect(() => {
    const outer = frame.current
    const inner = sheets.current
    if (!outer || !inner) return
    const fit = () => {
      const scale = Math.min(1, outer.clientWidth / inner.offsetWidth)
      inner.style.transform = `scale(${scale})`
      outer.style.height = `${inner.offsetHeight * scale}px`
    }
    const observer = new ResizeObserver(fit)
    observer.observe(outer)
    observer.observe(inner)
    return () => observer.disconnect()
  }, [])

  const pages = count === 1 ? '1 page' : `${count} pages`
  return (
    <div className="flex flex-col gap-3">
      <p className="flex items-center justify-center gap-2 text-small text-ink-muted">
        {count === 0 ? (
          <>
            <Spinner label="Laying out the pages" />
            Laying out the pages…
          </>
        ) : (
          `${describe?.(count) ?? pages}. To change the text, go back to writing.`
        )}
      </p>
      <div ref={frame} className="overflow-hidden">
        {/* Each page is a sheet of its own on the desk (the padding keeps their edges in view). */}
        <div
          ref={sheets}
          className="mx-auto flex w-max origin-top-left flex-col gap-6 px-1 pt-px pb-3 *:shadow-stock"
        />
      </div>
    </div>
  )
}
