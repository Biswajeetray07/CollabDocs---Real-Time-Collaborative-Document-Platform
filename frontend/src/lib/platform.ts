/** Apple keyboards say ⌘ where others say Ctrl. */
export const IS_MAC =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)

/** The label of the main shortcut key: "⌘" or "Ctrl". */
export const MOD_KEY_LABEL = IS_MAC ? '⌘' : 'Ctrl'

/**
 * A shortcut as shown in hints: shortcutLabel('K') → "⌘K" or "Ctrl K"; with Shift: "⌘⇧F" or
 * "Ctrl Shift F"; with Alt: "⌘⌥M" or "Ctrl Alt M".
 */
export function shortcutLabel(
  key: string,
  { shift = false, alt = false }: { shift?: boolean; alt?: boolean } = {},
): string {
  if (IS_MAC) return `⌘${alt ? '⌥' : ''}${shift ? '⇧' : ''}${key}`
  return `Ctrl ${alt ? 'Alt ' : ''}${shift ? 'Shift ' : ''}${key}`
}

/** Typing in a field (or the editor): single-key shortcuts like "?" must leave it alone. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  )
}

/** The main shortcut key is held (⌘ on Apple keyboards, Ctrl elsewhere). */
export function isModKey(event: KeyboardEvent | { metaKey: boolean; ctrlKey: boolean }): boolean {
  return IS_MAC ? event.metaKey : event.ctrlKey
}
