/**
 * Accent tones. Each maps to a pale wash with deep text (tags, badges, notices) and to a
 * solid dot colour (eyebrows, status dots). Meaning across the app:
 * - sky (teal green): Admin, documents, links, selection
 * - brand (coral): Owner, folders, what is new
 * - cyan (green): Editor, success, live
 * - amber: warning, pending, comments
 * - coral (red): danger, errors
 * - grey: Viewer, neutral
 */
export type Tone = 'cyan' | 'amber' | 'coral' | 'sky' | 'brand' | 'grey'

export const toneWash: Record<Tone, string> = {
  brand: 'bg-brand-wash text-brand-deep',
  cyan: 'bg-cyan-wash text-cyan-deep',
  amber: 'bg-amber-wash text-amber-deep',
  coral: 'bg-coral-wash text-coral-deep',
  sky: 'bg-sky-wash text-sky-deep',
  grey: 'bg-grey-wash text-grey-deep',
}

export const toneDot: Record<Tone, string> = {
  brand: 'bg-brand',
  cyan: 'bg-cyan',
  amber: 'bg-amber',
  coral: 'bg-coral',
  sky: 'bg-sky',
  grey: 'bg-ink-faint',
}
