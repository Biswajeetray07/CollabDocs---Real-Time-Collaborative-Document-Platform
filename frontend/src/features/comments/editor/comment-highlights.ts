import { Extension } from '@tiptap/react'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { resolveAnchor, type TextRange } from './anchors'
import { DRAFT_ID, type AnchoredItem, type CommentUiStore } from './comment-ui-store'

/*
 * Highlights the text of every open conversation (and of the comment being written) without
 * changing the document: the highlights are decorations, so nothing about them is saved or sent
 * to the others. Local edits move them like any position; after a change from the shared document
 * (someone else, undo, first load) they are placed again from their sticky anchors.
 */

interface HighlightState {
  items: readonly AnchoredItem[]
  activeId: string | null
  located: boolean
  ranges: ReadonlyMap<string, TextRange>
  decorations: DecorationSet
}

interface HighlightMeta {
  items: readonly AnchoredItem[]
  activeId: string | null
  live: boolean
}

const highlightsKey = new PluginKey<HighlightState>('comment-highlights')

/** Places every anchor in `state`'s document, read through `syncState`'s shared document. */
function placeAll(state: EditorState, syncState: EditorState, items: readonly AnchoredItem[]) {
  const ranges = new Map<string, TextRange>()
  for (const item of items) {
    const range = resolveAnchor(state, item.anchor, syncState)
    if (range) ranges.set(item.id, range)
  }
  return ranges
}

function mapAll(ranges: ReadonlyMap<string, TextRange>, tr: Transaction) {
  const mapped = new Map<string, TextRange>()
  for (const [id, range] of ranges) {
    // Typing just before or just after the text does not join it.
    const from = tr.mapping.map(range.from, 1)
    const to = tr.mapping.map(range.to, -1)
    if (from < to) mapped.set(id, { from, to })
  }
  return mapped
}

function decorate(
  doc: ProseMirrorNode,
  ranges: ReadonlyMap<string, TextRange>,
  activeId: string | null,
) {
  const decorations: Decoration[] = []
  for (const [id, { from, to }] of ranges) {
    const className =
      id === DRAFT_ID
        ? 'comment-highlight-draft'
        : id === activeId
          ? 'comment-highlight comment-highlight-active'
          : 'comment-highlight'
    decorations.push(Decoration.inline(from, to, { class: className }))
  }
  return DecorationSet.create(doc, decorations)
}

/** The smallest conversation whose text contains `pos` (the most specific one). */
function threadAt(ranges: ReadonlyMap<string, TextRange>, pos: number) {
  let hit: string | null = null
  let size = Infinity
  for (const [id, { from, to }] of ranges) {
    if (id === DRAFT_ID || pos < from || pos > to) continue
    if (to - from < size) {
      hit = id
      size = to - from
    }
  }
  return hit
}

function geometryOf(view: EditorView) {
  return {
    element: view.dom,
    topOf: (pos: number) => {
      try {
        return view.coordsAtPos(Math.min(pos, view.state.doc.content.size)).top
      } catch {
        return null
      }
    },
    scrollTo: ({ from }: TextRange) => {
      let top: number
      try {
        top = view.coordsAtPos(Math.min(from, view.state.doc.content.size)).top
      } catch {
        return
      }
      // Below the sticky header and toolbar, a third of the way down.
      if (top > 140 && top < window.innerHeight - 80) return
      window.scrollBy({ top: top - window.innerHeight / 3, behavior: 'smooth' })
    },
  }
}

function highlightsPlugin(store: CommentUiStore) {
  return new Plugin<HighlightState>({
    key: highlightsKey,
    state: {
      init: (_config, state) => ({
        items: [],
        activeId: null,
        located: false,
        ranges: new Map(),
        decorations: DecorationSet.create(state.doc, []),
      }),
      apply(tr, value, oldState, newState) {
        const meta = tr.getMeta(highlightsKey) as HighlightMeta | undefined
        const items = meta ? meta.items : value.items
        const activeId = meta ? meta.activeId : value.activeId
        const located = meta ? meta.live : value.located

        let ranges = value.ranges
        const fromSharedDocument = tr.getMeta(ySyncPluginKey) !== undefined
        if (
          fromSharedDocument ||
          (meta && (meta.items !== value.items || meta.live !== value.located))
        ) {
          // The sync plugin keeps the same shared document and mapping objects in every state;
          // the new state may not have its value yet if that plugin comes after this one.
          const syncState = ySyncPluginKey.getState(newState) ? newState : oldState
          ranges = placeAll(newState, syncState, items)
        } else if (tr.docChanged) {
          ranges = mapAll(value.ranges, tr)
        }

        if (
          ranges === value.ranges &&
          activeId === value.activeId &&
          items === value.items &&
          located === value.located
        ) {
          return value
        }
        const decorations =
          ranges === value.ranges && activeId === value.activeId
            ? value.decorations
            : decorate(newState.doc, ranges, activeId)
        return { items, activeId, located, ranges, decorations }
      },
    },
    props: {
      decorations: (state) => highlightsKey.getState(state)?.decorations,
      handleClick(view, pos) {
        const value = highlightsKey.getState(view.state)
        if (!value) return false
        const id = threadAt(value.ranges, pos)
        if (id) store.focusThread(id)
        else store.activate(null)
        // The click still places the caret as usual.
        return false
      },
    },
    view(view) {
      const owner = {}
      let published: HighlightState | null = null
      let destroyed = false

      function publish() {
        const value = highlightsKey.getState(view.state)
        if (!value) return
        if (published && published.ranges === value.ranges && published.located === value.located) {
          // Same places, but the text itself may have moved (an edit elsewhere).
          if (published.decorations !== value.decorations) store.notifyLayout()
          published = value
          return
        }
        published = value
        store.setPlaces(owner, value.ranges, value.located)
      }

      /** Hands the store's conversations, draft and active one to the plugin state. */
      function pull() {
        if (destroyed) return
        const ui = store.getSnapshot()
        const value = highlightsKey.getState(view.state)
        if (
          !value ||
          (value.items === ui.anchored && value.activeId === ui.activeId && value.located === ui.live)
        ) {
          return
        }
        const meta: HighlightMeta = { items: ui.anchored, activeId: ui.activeId, live: ui.live }
        view.dispatch(view.state.tr.setMeta(highlightsKey, meta).setMeta('addToHistory', false))
      }

      const unsubscribe = store.subscribe(() => queueMicrotask(pull))
      const stopGeometry = store.setGeometry(geometryOf(view))
      // Not while the view is still being built.
      queueMicrotask(pull)

      return {
        update: () => publish(),
        destroy: () => {
          destroyed = true
          unsubscribe()
          stopGeometry()
          store.clearPlaces(owner)
        },
      }
    },
  })
}

export interface CommentHighlightsOptions {
  store: CommentUiStore | null
}

/** Comment highlights for the live editor (no store: nothing is highlighted). */
export const CommentHighlights = Extension.create<CommentHighlightsOptions>({
  name: 'commentHighlights',
  addOptions: () => ({ store: null }),
  addProseMirrorPlugins() {
    return this.options.store ? [highlightsPlugin(this.options.store)] : []
  },
})
