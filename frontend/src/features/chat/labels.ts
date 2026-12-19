import type { ChatSender } from './types'

/** Who wrote a message; the account may have been deleted since. */
export const senderName = (sender: ChatSender | null) => sender?.name ?? 'Deleted account'
