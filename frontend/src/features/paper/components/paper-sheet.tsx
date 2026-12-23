import { useEffect, useRef, type ReactNode } from 'react'
import { titleBlock } from '../build-paper'
import { loadFonts } from '../lay-out-pages'
import type { PaperDetails } from '../types'

interface PaperSheetProps {
  /** The paper's title. */
  name: string
  /** Until they have loaded, the text has no format yet. */
  details: PaperDetails | undefined
  /** The editor's text. */
  children: ReactNode
}

/** The writing screen of a paper: its title block and text in the style of its format. */
export function PaperSheet({ name, details, children }: PaperSheetProps) {
  const title = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!details) return
    void loadFonts(details.format)
    const block = titleBlock(name, details)
    title.current?.replaceChildren(...block.childNodes)
  }, [name, details])

  return (
    <div className="paper-format paper-text" data-format={details?.format}>
      {details && <div ref={title} className="paper-front" />}
      {children}
    </div>
  )
}
