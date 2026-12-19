import { useSyncExternalStore } from 'react'

function subscribe(listener: () => void): () => void {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

const getSnapshot = () => document.visibilityState === 'visible'

/** Whether this tab is the one on screen (false while minimised or in a background tab). */
export function usePageVisible(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot)
}
