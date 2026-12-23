import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api/api-error'
import { savedChatsApi, streamAssistant } from './api'
import { AssistantChat } from './chat-store'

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
async function ask(chat: AssistantChat, text: string) {
  chat.send({ text }, false, 'auto')
  await vi.waitFor(() => expect(chat.getSnapshot().busy).toBe(false))
  await chat.save()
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
