import { Schema, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { describe, expect, it } from 'vitest'
import { entryLine, parseEntryLine } from './entries'
import { addEntry, deleteEntry, entryAt, moveEntry } from './entry-changes'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*' },
    heading: { group: 'block', content: 'text*' },
    bulletList: { group: 'block', content: 'listItem+' },
    listItem: { content: 'paragraph block*' },
    resumeEntry: {
      group: 'block',
      content: 'text*',
      attrs: { organisation: { default: '' }, place: { default: '' }, dates: { default: '' } },
    },
    text: {},
  },
})

const block = (type: string, text = '') => schema.node(type, null, text ? schema.text(text) : [])
const heading = (text: string) => block('heading', text)
const line = (text = '') => block('paragraph', text)
const entry = (text = '') => block('resumeEntry', text)
const bullets = (...texts: string[]) =>
  schema.node('bulletList', null, texts.map((text) => schema.node('listItem', null, line(text))))

/** The document with the cursor at the end of this text. */
function stateOf(blocks: ProseMirrorNode[], cursorAfter: string): EditorState {
  const doc = schema.node('doc', null, blocks)
  let cursor = 0
  doc.descendants((node, pos) => {
    if (node.text === cursorAfter) cursor = pos + node.nodeSize
  })
  return EditorState.create({ doc, selection: TextSelection.create(doc, cursor) })
}

/** "type:text" of every block, and where the cursor is. */
function outcome(tr: Transaction | null) {
  if (!tr) return null
  return {
    blocks: tr.doc.children.map((node) => `${node.type.name}:${node.textContent}`),
    cursorIn: tr.selection.$head.parent.textContent,
  }
}

const jobs = [
  heading('Experience'),
  entry('First'),
  bullets('one', 'two'),
  line(),
  entry('Second'),
  bullets('three'),
  heading('Education'),
  entry('Degree'),
]

describe('entries of a resume', () => {
  it('know which blocks belong to them', () => {
    const { doc } = stateOf(jobs, 'one')
    expect([0, 1, 2, 3, 4, 5, 6, 7, 99].map((index) => entryAt(doc, index))).toEqual([
      ...[null, 1, 1, 1, 4, 4, null, 7, 7],
    ])
  })

  it('move with their bullets and the cursor, and leave empty lines where they are', () => {
    const swapped = [
      ...['heading:Experience', 'resumeEntry:Second', 'bulletList:three', 'paragraph:'],
      ...['resumeEntry:First', 'bulletList:onetwo', 'heading:Education', 'resumeEntry:Degree'],
    ]
    expect(outcome(moveEntry(stateOf(jobs, 'two'), 1, 1))).toEqual({
      blocks: swapped,
      cursorIn: 'two',
    })
    expect(outcome(moveEntry(stateOf(jobs, 'three'), 4, -1))).toEqual({
      blocks: swapped,
      cursorIn: 'three',
    })
    // Moved with its buttons while the cursor is somewhere else.
    expect(outcome(moveEntry(stateOf(jobs, 'Education'), 4, -1))?.cursorIn).toBe('Second')
  })

  it('stay in their section', () => {
    expect(moveEntry(stateOf(jobs, 'First'), 1, -1)).toBeNull()
    expect(moveEntry(stateOf(jobs, 'Second'), 4, 1)).toBeNull()
    expect(moveEntry(stateOf(jobs, 'Degree'), 7, -1)).toBeNull()
  })

  it('are deleted with their bullets', () => {
    expect(outcome(deleteEntry(stateOf(jobs, 'one'), 1))?.blocks.slice(0, 3)).toEqual([
      ...['heading:Experience', 'paragraph:', 'resumeEntry:Second'],
    ])
    expect(outcome(deleteEntry(stateOf([entry('Only')], 'Only'), 0))?.blocks).toEqual([
      'paragraph:',
    ])
  })

  it('are added below the one the cursor is in, like it', () => {
    const afterJob = outcome(addEntry(stateOf(jobs, 'one')))
    expect(afterJob?.blocks.slice(2, 6)).toEqual([
      ...['bulletList:onetwo', 'resumeEntry:', 'bulletList:', 'paragraph:'],
    ])
    expect(afterJob?.cursorIn).toBe('')
    // A degree without bullets: the next one has none either.
    expect(outcome(addEntry(stateOf(jobs, 'Degree')))?.blocks.slice(7)).toEqual([
      ...['resumeEntry:Degree', 'resumeEntry:'],
    ])
    expect(outcome(addEntry(stateOf(jobs, 'Education')))?.blocks.slice(6)).toEqual([
      ...['heading:Education', 'resumeEntry:', 'bulletList:', 'resumeEntry:Degree'],
    ])
  })

  it('take the place of an empty line', () => {
    const doc = schema.node('doc', null, [heading('Awards'), line()])
    const state = EditorState.create({ doc, selection: TextSelection.atEnd(doc) })
    expect(outcome(addEntry(state))?.blocks).toEqual([
      ...['heading:Awards', 'resumeEntry:', 'bulletList:'],
    ])
  })

  it('are read by the assistant as one line, each part in its place', () => {
    expect(entryLine('Engineer', { organisation: 'Acme', place: '', dates: '2022 – 2024' })).toBe(
      '### Engineer | Acme |  | 2022 – 2024',
    )
    expect(entryLine('', undefined)).toBe('###  |  |  | ')
  })

  it('are made again from the line the assistant writes', () => {
    const job = { title: 'Engineer', organisation: 'Acme', place: 'Pune', dates: '2022 – 2024' }
    expect(parseEntryLine(entryLine(job.title, job))).toEqual(job)
    expect(parseEntryLine('Engineer | Acme | Pune | 2022 – 2024')).toEqual(job)
    expect(parseEntryLine('### Engineer | Acme | 2022 – 2024')).toEqual({ ...job, place: '' })
    expect(parseEntryLine('### Chat app | Personal project')).toEqual({
      ...{ title: 'Chat app', organisation: 'Personal project', place: '', dates: '' },
    })
    expect(parseEntryLine('### Languages')).toBeNull()
  })
})
