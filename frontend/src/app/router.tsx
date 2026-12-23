import { createBrowserRouter, type RouteObject } from 'react-router'
import { FullScreenSpinner } from '@/components/ui/spinner'
import { GuestOnly, RequireAuth } from './guards'
import { PageError } from './page-error'
import { RootLayout } from './root-layout'
import { RouteErrorPage } from './route-error-page'

/*
 * Route map. Every page and layout is loaded lazily (`lazy`), so each one is its own small
 * file downloaded on first visit: the login page never downloads the editor, and signed-out
 * visitors never download the app shell. Guards are tiny and load up front.
 */

const authLayout = async () => ({
  Component: (await import('@/components/layout/auth-layout')).AuthLayout,
})

const appShell = async () => ({
  Component: (await import('@/components/layout/app-shell')).AppShell,
})

/** Development-only pages, stripped from production builds. */
const devRoutes: RouteObject[] = import.meta.env.DEV
  ? [
      {
        path: 'dev/ui',
        lazy: async () => ({ Component: (await import('@/dev/ui-gallery-page')).default }),
      },
    ]
  : []

/** /w/:workspaceId and below (inside the workspace layout, which keeps its panels). */
const workspacePages: RouteObject[] = [
  {
    index: true,
    lazy: async () => ({
      Component: (await import('@/features/workspaces/pages/workspace-overview-page')).default,
    }),
  },
  {
    path: 'f/:folderId',
    lazy: async () => ({
      Component: (await import('@/features/documents/pages/folder-page')).default,
    }),
  },
  {
    path: 'd/:documentId',
    lazy: async () => ({
      Component: (await import('@/features/documents/pages/document-page')).default,
    }),
  },
  {
    path: 'members',
    lazy: async () => ({
      Component: (await import('@/features/members/pages/members-page')).default,
    }),
  },
  {
    path: 'activity',
    lazy: async () => ({
      Component: (await import('@/features/activity/pages/activity-page')).default,
    }),
  },
  {
    path: 'settings',
    lazy: async () => ({
      Component: (await import('@/features/workspaces/pages/workspace-settings-page')).default,
    }),
  },
]

/** Signed-in pages, drawn inside the app shell. */
const shellPages: RouteObject[] = [
  {
    index: true,
    lazy: async () => ({
      Component: (await import('@/features/workspaces/pages/workspaces-home-page')).default,
    }),
  },
  {
    path: 'w/:workspaceId',
    lazy: async () => ({
      Component: (await import('@/features/workspaces/pages/workspace-layout')).default,
    }),
    // A crash in one of its pages leaves the workspace's chat and assistant panels working.
    children: [{ ErrorBoundary: PageError, children: workspacePages }],
  },
  {
    path: 'settings',
    lazy: async () => ({
      Component: (await import('@/features/account/pages/settings-page')).default,
    }),
  },
]

const routes: RouteObject[] = [
  {
    Component: RootLayout,
    ErrorBoundary: RouteErrorPage,
    HydrateFallback: FullScreenSpinner,
    children: [
      // Signed-out pages (module 1)
      {
        Component: GuestOnly,
        children: [
          {
            lazy: authLayout,
            children: [
              {
                path: 'login',
                lazy: async () => ({
                  Component: (await import('@/features/auth/pages/login-page')).default,
                }),
              },
              {
                path: 'register',
                lazy: async () => ({
                  Component: (await import('@/features/auth/pages/register-page')).default,
                }),
              },
              {
                path: 'verify',
                lazy: async () => ({
                  Component: (await import('@/features/auth/pages/verify-page')).default,
                }),
              },
              {
                path: 'forgot-password',
                lazy: async () => ({
                  Component: (await import('@/features/auth/pages/forgot-password-page')).default,
                }),
              },
              {
                path: 'reset-password',
                lazy: async () => ({
                  Component: (await import('@/features/auth/pages/reset-password-page')).default,
                }),
              },
            ],
          },
        ],
      },

      // Opened from invitation emails, signed in or not (module 4)
      {
        lazy: authLayout,
        children: [
          {
            path: 'invitations/:invitationId',
            lazy: async () => ({
              Component: (await import('@/features/members/pages/invitation-page')).default,
            }),
          },
        ],
      },

      // Published blog posts: for anyone, without an account
      {
        path: 'blog/:slug',
        lazy: async () => ({
          Component: (await import('@/features/blog/pages/public-post-page')).default,
        }),
      },

      // Signed-in app
      {
        Component: RequireAuth,
        children: [
          {
            lazy: appShell,
            // A page that crashes is replaced by PageError inside the shell; the shell stays.
            children: [{ ErrorBoundary: PageError, children: shellPages }],
          },
        ],
      },

      ...devRoutes,

      {
        path: '*',
        lazy: async () => ({ Component: (await import('./pages/not-found-page')).default }),
      },
    ],
  },
]

export const router = createBrowserRouter(routes)
