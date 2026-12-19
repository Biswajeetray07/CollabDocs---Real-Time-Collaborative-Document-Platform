import type { EditorState } from '@tiptap/pm/state'
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { MAX_QUOTE_LENGTH, type CommentAnchor } from '../types'

/*
 * A comment on some text stores where that text is as two sticky positions in the shared Yjs
 * document (not ProseMirror numbers, which change with every edit before them). Anyone can turn
 * them back into the text's current place, whatever was typed meanwhile, by whomever.
 */

export interface TextRange {
  from: number
  to: number
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** The sticky anchor of [from, to] in the live document; null if the editor isn't live. */
export function createAnchor(state: EditorState, { from, to }: TextRange): CommentAnchor | null {
  const sync = ySyncPluginKey.getState(state)
  if (!sync || from >= to) return null
  try {
    const { type, binding } = sync
    const start = absolutePositionToRelativePosition(from, type, binding.mapping)
    const end = absolutePositionToRelativePosition(to, type, binding.mapping)
    return {
      start: toBase64(Y.encodeRelativePosition(start)),
      end: toBase64(Y.encodeRelativePosition(end)),
    }
  } catch {
    return null
  }
}

/** Decoded anchors are reused: the same conversations are placed again after every change. */
const decoded = new Map<string, Y.RelativePosition | null>()
const MAX_DECODED = 2000

function decode(encoded: string): Y.RelativePosition | null {
  let position = decoded.get(encoded)
  if (position === undefined) {
    try {
      position = Y.decodeRelativePosition(fromBase64(encoded))
    } catch {
      position = null
    }
    if (decoded.size >= MAX_DECODED) decoded.clear()
    decoded.set(encoded, position)
  }
  return position
}

/**
 * Where the anchored text is now in `state`'s document; null once it has been deleted (or can't
 * be found). `syncState`: a state holding the sync plugin's value, if `state` doesn't yet.
 */
export function resolveAnchor(
  state: EditorState,
  anchor: CommentAnchor,
  syncState: EditorState = state,
): TextRange | null {
  const sync = ySyncPluginKey.getState(syncState)
  if (!sync) return null
  const start = decode(anchor.start)
  const end = decode(anchor.end)
  if (!start || !end) return null
  try {
    const { doc, type, binding } = sync
    const from = relativePositionToAbsolutePosition(doc, type, start, binding.mapping)
    const to = relativePositionToAbsolutePosition(doc, type, end, binding.mapping)
    if (from === null || to === null) return null
    const size = state.doc.content.size
    if (from < 0 || to > size || from >= to) return null
    // Everything in between was deleted: only empty structure is left.
    if (state.doc.textBetween(from, to, '', '\u00a0').length === 0) return null
    return { from, to }
  } catch {
    return null
  }
}

/**
 * The selected text as it is quoted with the conversation (blocks on their own lines). The server
 * counts UTF-16 units: a long selection is shortened without splitting a character.
 */
export function quoteOf(state: EditorState, { from, to }: TextRange): string {
  const text = state.doc.textBetween(from, to, '\n', ' ').replace(/[^\S\n]+\n/g, '\n').trim()
  if (text.length <= MAX_QUOTE_LENGTH) return text
  let short = ''
  for (const char of text) {
    if (short.length + char.length > MAX_QUOTE_LENGTH - 1) break
    short += char
  }
  return `${short.trimEnd()}…`
}
