import { TrashIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/button'
import { QueryError } from '@/components/ui/query-error'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/cn'
import { formatRelative } from '@/lib/format'
import { useNow } from '@/lib/use-now'
import { useSavedChats } from '../queries'
import type { SavedChatItem } from '../types'

/** As many as the backend lists. */
const MAX_LISTED = 100

interface ChatHistoryProps {
  workspaceId: string
  /** The chat that was in the panel. */
  currentId: string
  onOpen: (chat: SavedChatItem) => void
  onDelete: (chat: SavedChatItem) => void
}

/** Your earlier chats with the assistant in this workspace. */
export function ChatHistory({ workspaceId, currentId, onOpen, onDelete }: ChatHistoryProps) {
  const query = useSavedChats(workspaceId)
  const now = useNow()

  if (query.isPending) {
    return (
      <div className="flex justify-center py-6 text-ink-faint">
        <Spinner className="size-5" label="Loading your chats" />
      </div>
    )
  }
  if (query.isLoadingError) {
    return (
      <QueryError
        what="your chats"
        error={query.error}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    )
  }

  const chats = query.data
  return (
    <>
      <div className="flex flex-col gap-1">
        <h3 className="text-heading">Your chats</h3>
        <p className="text-small text-ink-muted">Only you can see them.</p>
      </div>
      {chats.length === 0 ? (
        <p className="py-4 text-center text-small text-ink-muted">
          No chats yet. Ask something and it is kept here.
        </p>
      ) : (
        <ul className="-mx-2 flex flex-col gap-0.5">
          {chats.map((chat) => (
            <li
              key={chat.id}
              className={cn(
                'flex items-center gap-1 rounded-field pr-1 transition-colors',
                chat.id === currentId ? 'bg-sky-wash' : 'hover:bg-surface-soft',
              )}
            >
              <button
                type="button"
                aria-current={chat.id === currentId || undefined}
                onClick={() => onOpen(chat)}
                className="flex min-w-0 flex-1 flex-col px-2 py-2 text-left"
              >
                <span className="truncate text-small font-medium text-ink-strong">{chat.title}</span>
                <span className="text-caption text-ink-muted">
                  {formatRelative(chat.updatedAt, now)}
                </span>
              </button>
              <IconButton label={`Delete “${chat.title}”`} size="sm" onClick={() => onDelete(chat)}>
                <TrashIcon className="size-4" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {chats.length === MAX_LISTED && (
        <p className="text-caption text-ink-muted">Your latest {MAX_LISTED} chats are shown.</p>
      )}
    </>
  )
}
