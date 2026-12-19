import { createContext, useContext } from 'react'

/*
 * The side panels of a workspace, opened from the rail at the right edge (or the round button on
 * small screens) and drawn one at a time in the shell's right-hand area:
 * - assistant, chat: on every workspace page;
 * - comments, versions: on a document.
 *
 * The open panel is kept by the shell, so it stays open while moving between pages (chat beside
 * one document, then the next). A link can open one with ?panel=…; the shell takes it from the
 * address and drops it there. A new panel is added here, gets an icon in the rail, and renders
 * its content inside <SidePanel>.
 */

export const PANEL_IDS = ['assistant', 'chat', 'comments', 'versions'] as const

export type PanelId = (typeof PANEL_IDS)[number]

/** In a link: the panel to open (?panel=comments). */
export const PANEL_PARAM = 'panel'

/** With the versions panel: the version shown in place of the document (?version=4). */
export const VERSION_PARAM = 'version'

/** With the comments panel: the conversation to show (?thread=…), e.g. from a notification. */
export const THREAD_PARAM = 'thread'

/** Address settings that belong to one panel: dropped when it closes. */
export const PANEL_SCOPED_PARAMS: Partial<Record<PanelId, readonly string[]>> = {
  versions: [VERSION_PARAM],
  comments: [THREAD_PARAM],
}

export function asPanelId(value: string | null): PanelId | null {
  return PANEL_IDS.find((id) => id === value) ?? null
}

export interface PanelsApi {
  /** The open panel; null when none is. */
  panel: PanelId | null
  openPanel: (next: PanelId | null) => void
  /** Opens it, or closes it if it is the open one (the rail's buttons). */
  togglePanel: (id: PanelId) => void
}

export const PanelsContext = createContext<PanelsApi | null>(null)

export function usePanels(): PanelsApi {
  const panels = useContext(PanelsContext)
  if (!panels) throw new Error('usePanels() must be used inside the app shell')
  return panels
}

/*
 * The open panel for code outside React (the live notification handler asks whether a reply
 * is already on screen). Kept up to date by the shell.
 */
let openPanelNow: PanelId | null = null

export function setOpenPanelNow(panel: PanelId | null) {
  openPanelNow = panel
}

export function getOpenPanelNow(): PanelId | null {
  return openPanelNow
}

/*
 * Width of the panel area (px): ONE width for every panel, remembered per user on this device.
 * Per-panel widths made the page reflow (text rewrapping) each time you switched panels.
 */

export const PANEL_MIN_WIDTH = 320
export const PANEL_MAX_WIDTH = 760
const DEFAULT_WIDTH = 460

const widthKey = (userId: string) => `collabdocs:panel-width:${userId}`

export function readPanelWidth(userId: string): number {
  try {
    const stored = Number(localStorage.getItem(widthKey(userId)))
    return stored > 0 && Number.isFinite(stored) ? clampPanelWidth(stored) : DEFAULT_WIDTH
  } catch {
    return DEFAULT_WIDTH
  }
}

export function rememberPanelWidth(userId: string, width: number) {
  try {
    localStorage.setItem(widthKey(userId), String(width))
  } catch {
    // Storage full or blocked: the width just isn't remembered.
  }
}

export function clampPanelWidth(width: number): number {
  return Math.round(Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, width)))
}
