import { useEffect } from 'react'

/*
 * The browser tab's title: "Q3 plan · Acme – CollabDocs", with "(3) " in front while there are
 * unread notifications. Each page sets its own parts; the bell sets the count.
 */

const APP_NAME = 'CollabDocs'

let pageTitle = APP_NAME
let unread = 0

function apply() {
  document.title = unread > 0 ? `(${unread > 99 ? '99+' : unread}) ${pageTitle}` : pageTitle
}

/** Sets the tab title from the most specific part to the least; empty parts are skipped. */
export function useDocumentTitle(...parts: Array<string | null | undefined>) {
  const named = parts.map((part) => part?.trim()).filter(Boolean)
  const title = named.length > 0 ? `${named.join(' · ')} – ${APP_NAME}` : APP_NAME

  useEffect(() => {
    pageTitle = title
    apply()
  }, [title])
}

/** Shows the unread count in the tab title while mounted (signed in). */
export function useUnreadCountInTitle(count: number) {
  useEffect(() => {
    unread = count
    apply()
    return () => {
      unread = 0
      apply()
    }
  }, [count])
}
