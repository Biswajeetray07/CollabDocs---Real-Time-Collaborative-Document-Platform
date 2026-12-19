import { createContext, useContext } from 'react'

/**
 * The app shell's right-hand area. A page shows a side panel (comments, chat, versions...) by
 * rendering <SidePanel>, which is drawn into this area. The shell makes room while a panel is
 * chosen (components/layout/panels.ts), and narrows its navigation when space is short.
 */
export interface SidePanelHost {
  /** Where panels are drawn; null until the shell has rendered it. */
  element: HTMLElement | null
}

export const SidePanelContext = createContext<SidePanelHost | null>(null)

export function useSidePanelHost(): SidePanelHost {
  const host = useContext(SidePanelContext)
  if (!host) throw new Error('useSidePanelHost() must be used inside the app shell')
  return host
}
