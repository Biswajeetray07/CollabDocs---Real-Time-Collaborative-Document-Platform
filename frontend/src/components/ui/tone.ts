/**
 * Accent tones. Each maps to a pale wash with deep text (tags, badges, notices) and to a
 * solid dot colour (eyebrows, status dots). Meaning across the app:
 * - cyan: Editor, success, live
 * - amber: Owner, warning, pending
 * - coral: Admin, danger, errors
 * - sky: links, selection, information
 * - grey: Viewer, neutral
 */
export type Tone = 'cyan' | 'amber' | 'coral' | 'sky' | 'grey'

export const toneWash: Record<Tone, string> = {
  cyan: 'bg-cyan-wash text-cyan-deep',
  amber: 'bg-amber-wash text-amber-deep',
  coral: 'bg-coral-wash text-coral-deep',
  sky: 'bg-sky-wash text-sky-deep',
  grey: 'bg-grey-wash text-grey-deep',
}

export const toneDot: Record<Tone, string> = {
  cyan: 'bg-cyan',
  amber: 'bg-amber',
  coral: 'bg-coral',
  sky: 'bg-sky',
  grey: 'bg-ink-faint',
}
