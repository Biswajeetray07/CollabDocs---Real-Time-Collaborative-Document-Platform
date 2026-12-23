import { describe, expect, it } from 'vitest'
import { titleOf, toSaved } from './saved-chat'
import type { AssistantMessage } from './types'

type Question = Extract<AssistantMessage, { role: 'user' }>
type Answer = Extract<AssistantMessage, { role: 'assistant' }>

const question = (content: string, change: Partial<Question> = {}): Question => ({
  id: 'q',
  role: 'user',
  content,
  input: { text: content },
  ...change,
})

const answer = (change: Partial<Answer> = {}): Answer => ({
  id: 'a',
  role: 'assistant',
  content: 'Here you go.',
  steps: [],
  status: 'done',
  actions: [],
  ...change,
})

describe('titleOf', () => {
  it('is the start of the first question, on one line', () => {
    expect(titleOf([question('Plan\n\n  the   launch'), answer()])).toBe('Plan the launch')
    expect(titleOf([question('x'.repeat(200))])).toHaveLength(80)
  })
})

describe('toSaved', () => {
  it('leaves the text of the document out', () => {
    const document = {
      id: 'doc',
      title: 'Plan',
      type: 'DOCUMENT' as const,
      text: 'Secret plan',
      selection: 'Secret',
      canEdit: true,
    }
    const [saved] = toSaved([question('Shorten', { input: { text: 'Shorten', document } })])

    expect(JSON.stringify(saved)).not.toContain('Secret')
    expect(saved).toMatchObject({ input: { document: { id: 'doc', title: 'Plan' }, earlier: true } })
  })

  it('keeps suggested changes as text, without their place', () => {
    const block = { pos: 3, json: { type: 'paragraph' } }
    const edits = [
      { id: 'a:0', action: 'replace' as const, block, text: 'New', number: 1, excerpt: 'Old', state: 'pending' as const },
    ]
    const [saved] = toSaved([answer({ edits })])

    expect(saved).toMatchObject({ earlier: true, edits: [{ text: 'New', excerpt: 'Old', block: null }] })
  })

  it('saves an answer still being written as stopped', () => {
    expect(toSaved([answer({ status: 'streaming' })])).toMatchObject([{ status: 'stopped' }])
  })

  it('keeps text for the document, which no longer waits there', () => {
    const draft = { text: 'Welcome.', place: 'cursor' as const, inDocument: true }
    const [saved] = toSaved([answer({ draft, writing: { edits: [] } })])

    expect(saved).toMatchObject({ draft: { text: 'Welcome.', inDocument: false }, writing: undefined })
  })

  it('keeps the latest 200 messages', () => {
    const many = Array.from({ length: 205 }, (_, index) => question('Hi', { id: `q${index}` }))
    const saved = toSaved(many)

    expect(saved).toHaveLength(200)
    expect(saved.at(-1)?.id).toBe('q204')
  })
})
