import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { JSONContent } from '@tiptap/react'

const WORDS_PER_MINUTE = 200

function countIn(text: string): number {
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length
}

/** Words in the open editor's text. */
export function countWords(doc: ProseMirrorNode): number {
  return countIn(doc.textBetween(0, doc.content.size, ' ', ' '))
}

/** Words in stored editor JSON. */
export function countStoredWords(content: unknown): number {
  return countIn(storedText((content ?? {}) as JSONContent))
}

function storedText(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? ''
  // The space keeps the last word of a block apart from the first of the next.
  return `${(node.content ?? []).map(storedText).join('')} `
}

export function readingTime(words: number): string {
  return `${Math.max(1, Math.round(words / WORDS_PER_MINUTE))} min read`
}
