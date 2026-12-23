import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { upsertMessage } from './cache'
import { chatKeys } from './queries'
import type { ChatMessage } from './types'

const message: ChatMessage = {
  id: 'm1',
  chatId: 'c1',
  sender: { id: 'u1', name: 'Ann' },
  content: 'Hi',
  isDeleted: false,
  deletedAt: null,
  document: null,
  replyTo: null,
  createdAt: '2026-12-24T10:00:00.000Z',
  updatedAt: '2026-12-24T10:00:00.000Z',
}

describe('upsertMessage', () => {
  it('counts a message as new while the chat was never opened', () => {
    expect(upsertMessage(new QueryClient(), 'w', message)).toBe(true)
  })

  it('counts a message in an opened chat only once', () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(chatKeys.messages('w'), {
      pages: [{ messages: [], hasMore: false, nextCursor: null }],
      pageParams: [undefined],
    })

    expect(upsertMessage(queryClient, 'w', message)).toBe(true)
    expect(upsertMessage(queryClient, 'w', message)).toBe(false)
  })
})
