import { Outlet, ScrollRestoration } from 'react-router'

/** Wraps every page: restores the scroll position on back/forward navigation. */
export function RootLayout() {
  return (
    <>
      <Outlet />
      <ScrollRestoration />
    </>
  )
}
