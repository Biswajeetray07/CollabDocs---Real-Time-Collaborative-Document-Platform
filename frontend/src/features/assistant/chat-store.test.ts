import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api/api-error'
import { savedChatsApi, streamAssistant } from './api'
import { AssistantChat } from './chat-store'
import type { AssistantEvent, AssistantInput } from './types'

vi.mock('./api', () => ({
  savedChatsApi: { list: vi.fn(), get: vi.fn(), save: vi.fn(), remove: vi.fn() },
  sendFeedback: vi.fn(),
  streamAssistant: vi.fn(),
}))

const save = vi.mocked(savedChatsApi.save)

beforeEach(() => {
  vi.resetAllMocks()
  save.mockImplementation(async (_workspaceId, chat) => ({ revision: chat.revision + 1 }))
  vi.mocked(streamAssistant).mockImplementation(async (_workspaceId, _body, onEvent) => {
    onEvent({ type: 'text', text: 'Hello!' })
    onEvent({ type: 'done' })
  })
})

/** Asks, and waits until the answer is there and saved. */
async function ask(chat: AssistantChat, text: string, input: Partial<AssistantInput> = {}) {
  chat.send({ text, ...input }, false, 'auto')
  await vi.waitFor(() => expect(chat.getSnapshot().busy).toBe(false))
  await chat.save()
}

/** The next answer is these events, and then what `after` does. */
function answerWith(events: AssistantEvent[], after?: () => void) {
  vi.mocked(streamAssistant).mockImplementationOnce(async (_workspaceId, _body, onEvent) => {
    events.forEach(onEvent)
    after?.()
  })
}

const lastAnswer = (chat: AssistantChat) => chat.getSnapshot().messages.at(-1)

/** A question about a document with two blocks (it is not open in an editor here). */
const about: Partial<AssistantInput> = {
  document: { id: 'doc', title: 'Plan', type: 'PRD', text: 'One\n\nTwo', canEdit: true },
  blocks: ['One', 'Two'].map((excerpt, pos) => ({ pos, json: { type: 'paragraph' }, excerpt })),
}

describe('AssistantChat', () => {
  it('saves every question and answer on top of the last save', async () => {
    const chat = new AssistantChat('w')
    await ask(chat, 'Hi')

    const saved = save.mock.lastCall![1]
    expect(saved).toMatchObject({ id: chat.id, title: 'Hi' })
    expect(saved.messages.map((message) => message.content)).toEqual(['Hi', 'Hello!'])
    expect(save.mock.calls.map(([, { revision }]) => revision)).toEqual(
      save.mock.calls.map((_call, index) => index),
    )
    expect(chat.getSnapshot().unsaved).toBe(false)
  })

  it('goes on as a chat of its own when another tab changed it', async () => {
    const chat = new AssistantChat('w', { id: 'shared', title: 'Plan', messages: [], revision: 4 })
    save.mockRejectedValueOnce(new ApiError('Changed somewhere else', 409))
    await ask(chat, 'Hi')

    expect(save.mock.calls[0][1]).toMatchObject({ id: 'shared', revision: 4 })
    expect(save.mock.calls[1][1]).toMatchObject({ id: chat.id, revision: 0, title: 'Plan' })
    expect(chat.id).not.toBe('shared')
  })

  it('says when it could not be saved', async () => {
    save.mockRejectedValue(new ApiError('Down', 503))
    const chat = new AssistantChat('w')
    await ask(chat, 'Hi')

    expect(chat.getSnapshot().unsaved).toBe(true)
  })

  it('is never saved again once discarded', async () => {
    const chat = new AssistantChat('w')
    await ask(chat, 'Hi')
    await chat.discard()
    save.mockClear()
    await chat.save()

    expect(save).not.toHaveBeenCalled()
  })
})

describe('text for the document', () => {
  it('is kept apart from what the assistant says, and sent back with its marks', async () => {
    const chat = new AssistantChat('w')
    answerWith([
      { type: 'text', text: 'Here is an introduction.' },
      { type: 'draft', text: 'Welcome ', place: 'new' },
      { type: 'draft', text: 'to Plan.', place: 'new' },
      { type: 'done' },
    ])
    await ask(chat, 'Write an introduction')

    expect(lastAnswer(chat)).toMatchObject({
      status: 'done',
      content: 'Here is an introduction.',
      draft: { text: 'Welcome to Plan.', place: 'new', inDocument: false },
    })

    await ask(chat, 'Shorter')
    const { messages } = vi.mocked(streamAssistant).mock.lastCall![1]
    expect(messages[1].content).toBe(
      'Here is an introduction.\n<for_document>\nWelcome to Plan.\n</for_document>',
    )
  })

  it('is an answer without anything said beside it', async () => {
    const chat = new AssistantChat('w')
    answerWith([{ type: 'draft', text: 'Welcome.', place: 'new' }])
    await ask(chat, 'Write an introduction')

    expect(lastAnswer(chat)).toMatchObject({ status: 'done', draft: { text: 'Welcome.' } })
  })

  it('is dropped when the assistant looks something up after all', async () => {
    const chat = new AssistantChat('w')
    answerWith([
      { type: 'draft', text: 'Too early', place: 'new' },
      { type: 'step', text: 'Searching' },
      { type: 'draft', text: 'Welcome.', place: 'new' },
      { type: 'done' },
    ])
    await ask(chat, 'Write an introduction')

    expect(lastAnswer(chat)).toMatchObject({ steps: ['Searching'], draft: { text: 'Welcome.' } })
  })
})

describe('changes while they are written', () => {
  it('are yours to decide when you stop, except one that may be half a replacement', async () => {
    const chat = new AssistantChat('w')
    answerWith(
      [
        { type: 'writing', from: 0, edits: [{ action: 'insert_after', block: 1, text: 'Fir' }] },
        { type: 'writing', from: 0, edits: [{ action: 'insert_after', block: 1, text: 'First' }] },
        { type: 'writing', from: 1, edits: [{ action: 'replace', block: 2, text: 'Sec' }] },
      ],
      () => {
        chat.stop()
        throw new Error('Aborted')
      },
    )
    await ask(chat, 'Draft it', about)

    const answer = lastAnswer(chat)
    expect(answer).toMatchObject({ status: 'stopped', writing: undefined })
    expect(answer).toHaveProperty('edits.length', 1)
    expect(answer).toMatchObject({ edits: [{ text: 'First', excerpt: 'One', state: 'pending' }] })
  })

  it('give way to the complete ones', async () => {
    const chat = new AssistantChat('w')
    answerWith([
      { type: 'writing', from: 0, edits: [{ action: 'insert_after', block: 1, text: 'Fir' }] },
      { type: 'actions', actions: [], edits: [{ action: 'insert_after', block: 1, text: 'First.' }] },
      { type: 'done' },
    ])
    await ask(chat, 'Draft it', about)

    expect(lastAnswer(chat)).toMatchObject({
      status: 'done',
      writing: undefined,
      edits: [{ text: 'First.' }],
    })
  })
})
