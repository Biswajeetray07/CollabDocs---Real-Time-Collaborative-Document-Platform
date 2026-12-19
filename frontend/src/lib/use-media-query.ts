import { useCallback, useSyncExternalStore } from 'react'

/** Tailwind's `lg` (64rem): side panels sit beside the page; below it they slide over the page. */
export const PANEL_DOCKS = '(min-width: 64rem)'

/** 90rem: room for the navigation, the page and a side panel side by side. */
export const ROOM_FOR_ALL = '(min-width: 90rem)'

/** Whether a CSS media query matches now (re-renders when that changes). */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}
