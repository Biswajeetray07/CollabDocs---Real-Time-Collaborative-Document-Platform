import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { mergeAttributes, Node, type Editor } from '@tiptap/react'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { PRIORITIES, progressText, readRequirement, STATUSES } from '@/features/prd/requirements'

/*
 * The requirements of a PRD: a list whose items have a number (R1, R2…), a priority and a
 * status. They are part of the shared text, so they are edited live, saved in versions,
 * commented on and exported like the rest of it.
 *
 * A number belongs to its requirement: people refer to "R3", so R3 stays R3 when others are
 * added, removed or moved. New ones get the next number in the document.
 */

const REQUIREMENT = 'requirement'

// ── Numbering ───────────────────────────────────────────────────────────────

/** Calls back with every requirement and its number (null: it has none yet). */
function eachRequirement(
  doc: ProseMirrorNode,
  visit: (number: number | null, pos: number) => void,
): void {
  doc.descendants((node, pos) => {
    if (node.type.name === REQUIREMENT) {
      const number: unknown = node.attrs.number
      visit(Number.isSafeInteger(number) ? (number as number) : null, pos)
      return false
    }
    return !node.isTextblock
  })
}

/** Gives a number to those without one, or with one that an earlier requirement has. */
function numberRequirements(state: EditorState): Transaction | null {
  const used = new Set<number>()
  const unnumbered: number[] = []
  eachRequirement(state.doc, (number, pos) => {
    if (number === null || used.has(number)) unnumbered.push(pos)
    else used.add(number)
  })
  if (unnumbered.length === 0) return null

  const { tr, storedMarks } = state
  let next = Math.max(0, ...used)
  for (const pos of unnumbered) tr.setNodeAttribute(pos, 'number', (next += 1))
  // Bold switched on stays on.
  return tr.setStoredMarks(storedMarks)
}

/** Copies of requirements that are still in the document get numbers of their own. */
function withoutNumbers(fragment: Fragment, used: ReadonlySet<number>): Fragment {
  const nodes: ProseMirrorNode[] = []
  fragment.forEach((node) => {
    if (node.isTextblock || node.isLeaf) {
      nodes.push(node)
      return
    }
    const isCopy = node.type.name === REQUIREMENT && used.has(node.attrs.number as number)
    const attrs = isCopy ? { ...node.attrs, number: null } : node.attrs
    nodes.push(node.type.create(attrs, withoutNumbers(node.content, used), node.marks))
  })
  return Fragment.from(nodes)
}

function numberingPlugin() {
  return new Plugin({
    // Your own changes: numbered in the same step, so one Ctrl+Z undoes both. Changes from the
    // shared document are left alone here, as the sync would not pass on what is added to them.
    appendTransaction(transactions, _before, state) {
      if (!transactions.some((tr) => tr.docChanged)) return null
      if (transactions.some((tr) => tr.getMeta(ySyncPluginKey) !== undefined)) return null
      return numberRequirements(state)
    },
    // Two people adding at the same moment both take the next number. Every editor then corrects
    // it the same way, so it does not matter who is first.
    view: () => ({
      update(view, before) {
        if (view.state.doc === before.doc || !view.editable || !numberRequirements(view.state)) return
        setTimeout(() => {
          if (view.isDestroyed || !view.editable) return
          const tr = numberRequirements(view.state)
          if (tr) view.dispatch(tr.setMeta('addToHistory', false))
        })
      },
    }),
    props: {
      transformPasted(slice, view) {
        const used = new Set<number>()
        eachRequirement(view.state.doc, (number) => {
          if (number !== null) used.add(number)
        })
        return new Slice(withoutNumbers(slice.content, used), slice.openStart, slice.openEnd)
      },
    },
  })
}

// ── The nodes ───────────────────────────────────────────────────────────────

function progressOf(list: ProseMirrorNode): string {
  return progressText(
    list.children.map((item) => ({ status: item.attrs.status, text: item.textContent })),
  )
}

/** Changes the page makes to a node's own parts (not its text) are not edits. */
export const outside = (content: HTMLElement) => (mutation: { type: string; target: globalThis.Node }) =>
  mutation.type !== 'selection' && !content.contains(mutation.target)

export const RequirementList = Node.create({
  name: 'requirementList',
  group: 'block',
  content: `${REQUIREMENT}+`,

  parseHTML() {
    return [{ tag: `div[data-type="${this.name}"]`, contentElement: 'ul' }]
  },

  // Printed and copied; on screen it is drawn by the node view below.
  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': this.name }),
      ['p', { class: 'requirement-progress' }, progressOf(node)],
      ['ul', 0],
    ]
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div')
      dom.dataset.type = this.name
      const progress = document.createElement('p')
      progress.className = 'requirement-progress'
      progress.contentEditable = 'false'
      progress.textContent = progressOf(node)
      const items = document.createElement('ul')
      dom.append(progress, items)

      return {
        dom,
        contentDOM: items,
        ignoreMutation: outside(items),
        update: (updated) => {
          if (updated.type !== this.type) return false
          progress.textContent = progressOf(updated)
          return true
        },
      }
    }
  },

  addProseMirrorPlugins: () => [numberingPlugin()],
})

/** Moves the requirement you are in up or down in its list. It keeps its number. */
function moveRequirement({ state, view }: Editor, by: -1 | 1): boolean {
  const { $from, $to, anchor, head } = state.selection
  if ($from.depth < 3 || !$from.sameParent($to)) return false
  const item = $from.node(-1)
  if (item.type.name !== REQUIREMENT) return false
  const neighbour = $from.node(-2).maybeChild($from.index(-2) + by)
  // Already first or last: nothing to do, but the key is ours.
  if (!neighbour) return true

  const start = $from.before(-1)
  const distance = by * neighbour.nodeSize
  const tr = state.tr.delete(start, start + item.nodeSize).insert(start + distance, item)
  tr.setSelection(TextSelection.create(tr.doc, anchor + distance, head + distance))
  view.dispatch(tr.scrollIntoView())
  return true
}

export const Requirement = Node.create({
  name: REQUIREMENT,
  content: 'paragraph',
  defining: true,

  addAttributes() {
    return {
      number: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element) => Number(element.dataset.number) || null,
        renderHTML: ({ number }) => ({ 'data-number': number as number | null }),
      },
      priority: {
        default: 'MUST',
        parseHTML: (element) => readRequirement({ ...element.dataset }).priority,
        renderHTML: ({ priority }) => ({ 'data-priority': priority as string }),
      },
      status: {
        default: 'TODO',
        keepOnSplit: false,
        parseHTML: (element) => readRequirement({ ...element.dataset }).status,
        renderHTML: ({ status }) => ({ 'data-status': status as string }),
      },
    }
  },

  parseHTML() {
    // Before the ordinary list item, which also reads <li>.
    return [{ tag: `li[data-type="${this.name}"]`, priority: 51, contentElement: 'div' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const { id, priority, status } = readRequirement(node.attrs)
    return [
      'li',
      mergeAttributes(HTMLAttributes, { 'data-type': this.name }),
      // One the assistant suggests gets its number once you accept it.
      ['span', { class: 'requirement-id' }, node.attrs.number === null ? 'New' : id],
      ['div', 0],
      ['span', { class: 'requirement-priority' }, PRIORITIES[priority]],
      ['span', { class: 'requirement-status' }, STATUSES[status]],
    ]
  },

  addKeyboardShortcuts() {
    return {
      // The next requirement, with the same priority. On an empty one it ends the list.
      Enter: () => this.editor.commands.splitListItem(this.name),
      'Alt-ArrowUp': () => moveRequirement(this.editor, -1),
      'Alt-ArrowDown': () => moveRequirement(this.editor, 1),
    }
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      let current = node
      const dom = document.createElement('li')
      dom.dataset.type = this.name
      const id = document.createElement('span')
      id.className = 'requirement-id'
      id.contentEditable = 'false'
      const text = document.createElement('div')

      function choice(attribute: 'priority' | 'status', options: Record<string, string>) {
        const select = document.createElement('select')
        select.className = `requirement-${attribute}`
        select.contentEditable = 'false'
        for (const [value, label] of Object.entries(options)) select.append(new Option(label, value))
        select.addEventListener('change', () => {
          const pos = getPos()
          if (!editor.isEditable || pos === undefined) {
            show()
            return
          }
          editor.commands.command(({ tr }) => {
            tr.setNodeAttribute(pos, attribute, select.value)
            return true
          })
        })
        return select
      }
      const priority = choice('priority', PRIORITIES)
      const status = choice('status', STATUSES)

      function show() {
        const requirement = readRequirement(current.attrs)
        id.textContent = requirement.id
        dom.dataset.priority = requirement.priority
        dom.dataset.status = requirement.status
        priority.value = requirement.priority
        priority.setAttribute('aria-label', `Priority of ${requirement.id}`)
        status.value = requirement.status
        status.setAttribute('aria-label', `Status of ${requirement.id}`)
      }
      show()
      dom.append(id, text, priority, status)

      return {
        dom,
        contentDOM: text,
        ignoreMutation: outside(text),
        // The two menus work on their own; the editor must not take their clicks and keys.
        stopEvent: (event) => event.target === priority || event.target === status,
        update: (updated) => {
          if (updated.type !== this.type) return false
          current = updated
          show()
          return true
        },
      }
    }
  },
})

// ── The toolbar button ──────────────────────────────────────────────────────

/** The lines of paragraphs and lists as requirements; null if there is anything else. */
function toRequirements(blocks: Fragment): ProseMirrorNode[] | null {
  const items: ProseMirrorNode[] = []
  for (const block of blocks.content) {
    const { requirement, paragraph } = block.type.schema.nodes
    const add = (line: ProseMirrorNode, isDone: boolean) => {
      if (line.content.size === 0) return
      const attrs = { status: isDone ? 'DONE' : 'TODO' }
      items.push(requirement.create(attrs, paragraph.create(null, line.content)))
    }
    if (block.type.name === 'paragraph') {
      add(block, false)
    } else if (['bulletList', 'orderedList', 'taskList'].includes(block.type.name)) {
      block.descendants((node, _pos, parent) => {
        if (node.isTextblock) add(node, parent?.attrs.checked === true)
        return !node.isTextblock
      })
    } else {
      return null
    }
  }
  return items
}

/**
 * Adds a requirement below the one you are in. Elsewhere, the lines or list you are in become
 * requirements; under anything else (a heading, a table) a new list starts.
 */
export function addRequirement(editor: Editor): void {
  const { state, view } = editor
  const { tr, doc } = state
  const { $from, $to } = state.selection
  const { requirement, requirementList, paragraph } = state.schema.nodes
  const blank = (priority = 'MUST') => requirement.create({ priority }, paragraph.create())

  let depth = $to.depth
  while (depth > 0 && $to.node(depth).type !== requirement) depth -= 1
  if (depth > 0) {
    const pos = $to.after(depth)
    tr.insert(pos, blank($to.node(depth).attrs.priority as string))
    tr.setSelection(TextSelection.create(tr.doc, pos + 2))
  } else {
    const start = $from.depth ? $from.before(1) : $from.pos
    const end = $to.depth ? $to.after(1) : $to.pos
    const items = toRequirements(doc.slice(start, end).content)
    const list = requirementList.create(null, items?.length ? items : [blank()])
    const at = items ? start : end
    tr.replaceWith(at, end, list)
    // The end of the last requirement's text: inside the list, the requirement, its paragraph.
    tr.setSelection(TextSelection.create(tr.doc, at + list.nodeSize - 3))
    if (tr.doc.resolve(at).nodeBefore?.type === requirementList) tr.join(at)
  }
  view.dispatch(tr.scrollIntoView())
  view.focus()
}
