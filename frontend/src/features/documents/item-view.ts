import { useState } from 'react'
import { useCurrentUser } from '@/features/auth/session'

/** How folder contents are shown: rows or tiles. */
export type ItemView = 'list' | 'grid'

const viewKey = (userId: string) => `collabdocs:item-view:${userId}`

/** List or grid, remembered per user on this device (list until they pick grid). */
export function useItemView(): [ItemView, (view: ItemView) => void] {
  const userId = useCurrentUser().id
  const [view, setView] = useState<ItemView>(() => {
    try {
      return localStorage.getItem(viewKey(userId)) === 'grid' ? 'grid' : 'list'
    } catch {
      return 'list'
    }
  })

  function choose(next: ItemView) {
    setView(next)
    try {
      localStorage.setItem(viewKey(userId), next)
    } catch {
      // Storage full or blocked: the choice just isn't remembered.
    }
  }

  return [view, choose]
}
