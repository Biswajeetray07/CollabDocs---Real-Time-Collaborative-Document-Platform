import type { PanelId } from '@/components/layout/panels'

/*
 * A document's own side panels (comments, version history). Which panel is open is kept by the
 * shell (components/layout/panels.ts); the address settings below go with these two.
 */
export { PANEL_PARAM, THREAD_PARAM, VERSION_PARAM } from '@/components/layout/panels'

export type DocumentPanel = Extract<PanelId, 'comments' | 'versions'>

/** The open panel, if it is one of the document's. */
export function asDocumentPanel(panel: PanelId | null): DocumentPanel | null {
  return panel === 'comments' || panel === 'versions' ? panel : null
}

/** A version number from the address, if it is one. */
export function asVersionNumber(value: string | null): number | null {
  if (value === null || !/^\d{1,9}$/.test(value)) return null
  const versionNumber = Number(value)
  return versionNumber >= 1 ? versionNumber : null
}
