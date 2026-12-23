import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useCurrentUser } from '@/features/auth/session'
import { commentKeys } from '@/features/comments/queries'
import { documentKeys } from '@/features/documents/queries'
import { sharingKeys } from '@/features/sharing/queries'
import { CollabSession } from './collab-session'

/**
 * Opens one document for live editing while the component is mounted, whatever its type (text
 * editor, roadmap board...). Mount the component with key={documentId}.
 */
export function useCollabSession(workspaceId: string, documentId: string) {
  const currentUser = useCurrentUser()
  const [session] = useState(
    () =>
      new CollabSession(documentId, {
        id: currentUser.id,
        name: currentUser.name ?? currentUser.email.split('@')[0],
      }),
  )
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const queryClient = useQueryClient()

  const onJoined = useEffectEvent(() => {
    // Opening the document recorded a visit.
    void queryClient.invalidateQueries({ queryKey: documentKeys.recent() })
    // Comment events only arrive while joined: after a gap (reconnect), catch up.
    void queryClient.invalidateQueries({ queryKey: commentKeys.all(workspaceId, documentId) })
  })
  const onGone = useEffectEvent(() => {
    // Lets the page find out (deleted → "Document not found").
    void queryClient.invalidateQueries({ queryKey: documentKeys.document(workspaceId, documentId) })
  })
  const onAccessChanged = useEffectEvent(() => {
    // The page's buttons (rename, share...) follow your new permission.
    void queryClient.invalidateQueries({ queryKey: sharingKeys.access(workspaceId, documentId) })
  })

  useEffect(
    () =>
      session.start({
        onJoined: () => onJoined(),
        onGone: () => onGone(),
        onAccessChanged: () => onAccessChanged(),
      }),
    [session],
  )

  // Leaving with changes the server has not confirmed yet: the browser asks first.
  useEffect(() => {
    if (!snapshot.unsaved) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [snapshot.unsaved])

  return { session, snapshot }
}
