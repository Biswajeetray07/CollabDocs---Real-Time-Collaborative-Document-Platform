import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import {
  NavLink,
  Outlet,
  useLocation,
  useMatch,
  useNavigate,
  useSearchParams,
} from 'react-router'
import {
  ActivityIcon,
  ChevronDownIcon,
  CloseIcon,
  DocumentIcon,
  HomeIcon,
  KeyboardIcon,
  LogOutIcon,
  MenuIcon,
  SearchIcon,
  SettingsIcon,
  SidebarIcon,
  UsersIcon,
} from '@/components/icons'
import { Avatar } from '@/components/ui/avatar'
import { IconButton } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { useLogout } from '@/features/auth/hooks'
import { useCurrentUser } from '@/features/auth/session'
import { LocationTrail } from '@/features/documents/components/breadcrumbs'
import { DocumentActionsProvider } from '@/features/documents/components/document-actions-provider'
import { DocumentTree } from '@/features/documents/components/document-tree'
import { NotificationBell } from '@/features/notifications/components/notification-bell'
import { ConnectionStatus } from '@/features/realtime/connection-status'
import { SidebarSearch } from '@/features/search/components/sidebar-search'
import { WorkspaceSwitcher } from '@/features/workspaces/components/workspace-switcher'
import { useNavWorkspaceId } from '@/features/workspaces/last-workspace'
import { useWorkspaceIdInUrl } from '@/features/workspaces/queries'
import { cn } from '@/lib/cn'
import { isModKey, isTypingTarget, shortcutLabel } from '@/lib/platform'
import { PANEL_DOCKS, ROOM_FOR_ALL, useMediaQuery } from '@/lib/use-media-query'
import { Logo } from './logo'
import { readNavCollapsed, rememberNavCollapsed } from './nav-preference'
import { PanelLauncher, PanelRail, PanelTabs } from './panel-rail'
import { PanelResizeHandle } from './panel-resize-handle'
import {
  asPanelId,
  PANEL_PARAM,
  PANEL_SCOPED_PARAMS,
  PanelsContext,
  readPanelWidth,
  rememberPanelWidth,
  setOpenPanelNow,
  type PanelId,
  type PanelsApi,
} from './panels'
import { SidePanelContext } from './side-panel-context'

/** Downloaded the first time search opens. */
const SearchDialog = lazy(() => import('@/features/search/components/search-dialog'))
/** Downloaded the first time the shortcut list opens. */
const ShortcutsDialog = lazy(() => import('./shortcuts-dialog'))

/** Waits until the browser is idle (or this long at most) before fetching code ahead. */
const PRELOAD_AFTER_MS = 3_000

/**
 * The document page and editor are the largest code in the app. Fetched once the app is idle
 * after sign-in, so the first document opens without waiting for the download.
 */
function preloadDocumentPage() {
  void import('@/features/documents/pages/document-page')
  void import('@/features/editor/components/document-editor')
}

/**
 * Layout for every signed-in page: sidebar (workspace switcher, navigation, folders) and a top
 * bar (search, notifications, account). Parts marked "module N" are filled in later.
 */
export function AppShell() {
  // Document actions (and their dialogs) are shared by the sidebar tree and the pages.
  return (
    <DocumentActionsProvider>
      <ShellFrame />
    </DocumentActionsProvider>
  )
}

/*
 * Four areas share the width: navigation (left), the page (middle, takes what is left), the
 * open side panel, and the rail of panel buttons (right edge, in a workspace). Who gives way:
 * - 90rem and up: all side by side;
 * - 64–90rem: with a panel open, the navigation narrows to icons (and is back when it closes);
 * - below 64rem: the navigation is a drawer, panels slide over the page, and a round button in
 *   the corner stands in for the rail.
 * You can also keep the navigation narrowed yourself, and set each panel's width (both
 * remembered on this device).
 */
function ShellFrame() {
  const user = useCurrentUser()
  const workspaceId = useWorkspaceIdInUrl()
  const documentId = useMatch('/w/:workspaceId/d/:documentId')?.params.documentId ?? null
  const [navOpen, setNavOpen] = useState(false)
  const [navCollapsed, setNavCollapsed] = useState(() => readNavCollapsed(user.id))
  const [panelElement, setPanelElement] = useState<HTMLElement | null>(null)
  const roomForAll = useMediaQuery(ROOM_FOR_ALL)
  const panelHost = useMemo(() => ({ element: panelElement }), [panelElement])

  // Which panel is open. Kept here, not in the address, so it stays open from page to page.
  const [chosenPanel, setChosenPanel] = useState<PanelId | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()

  // A link can open one (?panel=comments): taken once per navigation, then dropped below.
  const linkedPanel = asPanelId(searchParams.get(PANEL_PARAM))
  const linkKey = linkedPanel ? location.key : null
  const [takenLink, setTakenLink] = useState<string | null>(null)
  if (linkKey !== takenLink) {
    setTakenLink(linkKey)
    if (linkedPanel) setChosenPanel(linkedPanel)
  }

  // A document's panels go when you leave the document; every panel when you leave the
  // workspace.
  const available = (id: PanelId) =>
    id === 'comments' || id === 'versions' ? documentId !== null : workspaceId !== null
  const panel = chosenPanel && available(chosenPanel) ? chosenPanel : null
  if (chosenPanel !== panel) setChosenPanel(panel)

  useEffect(() => {
    if (!linkedPanel) return
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current)
        params.delete(PANEL_PARAM)
        return params
      },
      { replace: true },
    )
  }, [linkedPanel, setSearchParams])

  useEffect(() => setOpenPanelNow(panel), [panel])

  const openPanel = useCallback(
    (next: PanelId | null) => {
      // Address settings of the panel being left (a previewed version, a linked conversation).
      const leaving = panel && panel !== next ? (PANEL_SCOPED_PARAMS[panel] ?? []) : []
      if (leaving.some((key) => searchParams.has(key))) {
        setSearchParams(
          (current) => {
            const params = new URLSearchParams(current)
            for (const key of leaving) params.delete(key)
            return params
          },
          { replace: true },
        )
      }
      setChosenPanel(next)
    },
    [panel, searchParams, setSearchParams],
  )

  const panelsApi = useMemo<PanelsApi>(
    () => ({
      panel,
      openPanel,
      togglePanel: (id) => openPanel(panel === id ? null : id),
    }),
    [panel, openPanel],
  )

  // Width of the panel area, the same for every panel (switching never moves the page).
  // Dragging changes it directly on the element, so the page is not re-rendered on every move;
  // letting go keeps it.
  const [width, setWidth] = useState(() => readPanelWidth(user.id))
  const panelAreaRef = useRef<HTMLDivElement>(null)

  function previewWidth(next: number) {
    panelAreaRef.current?.style.setProperty('--panel-width', `${next}px`)
  }

  function keepWidth(next: number) {
    setWidth(next)
    rememberPanelWidth(user.id, next)
    previewWidth(next)
  }

  // Room is made as soon as a panel is chosen, not once it has drawn itself: the assistant and
  // the chat download their code the first time, and waiting for that made the page jump.
  const panelOpen = panel !== null
  const autoCollapsed = panelOpen && !roomForAll
  const collapsed = navCollapsed || autoCollapsed

  /*
   * Search. This workspace: typed into the sidebar, whose results replace the folder tree
   * (Ctrl/⌘+K focuses it; outside a workspace it opens the search of all workspaces instead).
   * All workspaces: the top bar's dialog (Ctrl/⌘+Shift+F).
   */
  const [searchOpen, setSearchOpen] = useState(false)
  const [sidebarSearch, setSidebarSearch] = useState('')
  const [focusSidebarSearch, setFocusSidebarSearch] = useState(false)
  const navDocked = useMediaQuery(PANEL_DOCKS)

  // Another workspace starts with an empty search. The sidebar's workspace (Home included).
  const navWorkspaceId = useNavWorkspaceId()
  const [searchedIn, setSearchedIn] = useState(navWorkspaceId)
  if (searchedIn !== navWorkspaceId) {
    setSearchedIn(navWorkspaceId)
    setSidebarSearch('')
  }

  function searchHere() {
    if (!navWorkspaceId) {
      setSearchOpen(true)
      return
    }
    // The box has to be on screen: open the drawer, or widen the narrowed navigation.
    if (!navDocked) setNavOpen(true)
    else if (collapsed) expandNav()
    setFocusSidebarSearch(true)
  }

  const searchEverywhere = useCallback(() => setSearchOpen(true), [])
  const sidebarSearchFocused = useCallback(() => setFocusSidebarSearch(false), [])

  const [showShortcuts, setShowShortcuts] = useState(false)

  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    // "?" (Shift+/ on most keyboards) lists the shortcuts, unless you are typing.
    if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (isTypingTarget(event.target) || event.defaultPrevented) return
      event.preventDefault()
      setShowShortcuts(true)
      return
    }
    if (!isModKey(event) || event.altKey) return
    const key = event.key.toLowerCase()
    if (key === 'k' && !event.shiftKey) {
      event.preventDefault()
      searchHere()
    } else if (key === 'f' && event.shiftKey) {
      event.preventDefault()
      searchEverywhere()
    }
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => onShortcut(event)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    const preload = () => preloadDocumentPage()
    if ('requestIdleCallback' in window) {
      const id = window.requestIdleCallback(preload, { timeout: PRELOAD_AFTER_MS })
      return () => window.cancelIdleCallback(id)
    }
    const timer = setTimeout(preload, PRELOAD_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])

  /*
   * After moving to another page, keyboard and screen reader users start at the page, not back
   * at the top of the navigation. Left alone when focus is already in the page (the editor
   * focuses itself) or in the sidebar search (its results are walked with the arrow keys).
   */
  const mainRef = useRef<HTMLElement>(null)
  const lastPathRef = useRef(location.pathname)
  useEffect(() => {
    if (lastPathRef.current === location.pathname) return
    lastPathRef.current = location.pathname
    const main = mainRef.current
    const active = document.activeElement
    if (!main || main.contains(active) || active?.closest('[data-keep-focus]')) return
    main.focus({ preventScroll: true })
  }, [location.pathname])

  const sidebarSearchProps = {
    text: sidebarSearch,
    onTextChange: setSidebarSearch,
    focusRequested: focusSidebarSearch,
    onFocused: sidebarSearchFocused,
  }

  // Esc closes the navigation drawer.
  useEffect(() => {
    if (!navOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNavOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navOpen])

  const closeNav = () => setNavOpen(false)

  function keepCollapsed(next: boolean) {
    setNavCollapsed(next)
    rememberNavCollapsed(user.id, next)
  }

  function expandNav() {
    // Narrowed only to fit the panel: the full navigation opens over the page instead.
    if (autoCollapsed) setNavOpen(true)
    else keepCollapsed(false)
  }

  return (
    <PanelsContext value={panelsApi}>
      <SidePanelContext value={panelHost}>
        <div className="relative isolate flex min-h-svh">
          {/* The desk under everything. Fixed, so its light stays put while pages scroll. */}
          <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 desk" />
          {/* Shown only when reached with Tab: jumps over the navigation to the page. */}
          <a
            href="#main"
            onClick={(event) => {
              event.preventDefault()
              mainRef.current?.focus()
            }}
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-field focus:bg-canvas focus:px-3 focus:py-2 focus:text-ui focus:font-medium focus:text-ink-strong focus:shadow-popover focus:ring-1 focus:ring-line"
          >
            Skip to content
          </a>

          {/* Desktop navigation: full, or narrowed to icons. */}
          <aside
            className={cn(
              // The navigation is the app's dark block, beside the light pages.
              'on-ink sticky top-0 hidden h-svh shrink-0 border-r border-line bg-desk lg:block',
              collapsed ? 'w-14' : 'w-62',
            )}
          >
            {collapsed ? (
              <SidebarRail onExpand={expandNav} onSearch={searchHere} />
            ) : (
              <Sidebar
                onNavigate={closeNav}
                onCollapse={() => keepCollapsed(true)}
                search={sidebarSearchProps}
              />
            )}
          </aside>

          {/* Navigation drawer (small screens, or opened from the icons while a panel is open) */}
          {navOpen && (
            <div className="fixed inset-0 z-40">
              <div
                className="absolute inset-0 animate-fade-in bg-ink-strong/30"
                onClick={closeNav}
                aria-hidden="true"
              />
              <aside
                aria-label="Navigation"
                className="on-ink absolute inset-y-0 left-0 w-72 max-w-[85%] animate-slide-from-left border-r border-line bg-desk shadow-dialog"
              >
                <IconButton
                  label="Close navigation"
                  onClick={closeNav}
                  className="absolute top-3 right-3"
                >
                  <CloseIcon className="size-4" />
                </IconButton>
                <Sidebar onNavigate={closeNav} search={sidebarSearchProps} />
              </aside>
            </div>
          )}

          <div className="flex min-w-0 flex-1 flex-col">
            <TopBar
              onOpenNav={() => setNavOpen(true)}
              onSearch={searchEverywhere}
              onShowShortcuts={() => setShowShortcuts(true)}
            />
            <main
              ref={mainRef}
              id="main"
              tabIndex={-1}
              className={cn(
                'flex-1 px-3 py-4 focus:outline-none sm:px-4 sm:py-5',
                // Beside an open panel, a tighter gap on that side.
                panelOpen ? 'lg:pr-2 lg:pl-4' : 'lg:px-4',
              )}
            >
              <Outlet />
            </main>
          </div>

          {/*
           * The side window (in a workspace): on large screens one card at the right edge, clear
           * of the window's edges. Nothing open: a slim column of panel buttons. A panel open:
           * the panel, with those buttons as tabs along its top. The page narrows to make room,
           * and follows as the panel is resized. Small screens have a round button instead, and
           * panels slide over the page.
           */}
          {workspaceId && (
            <div className="lg:sticky lg:top-0 lg:flex lg:h-svh lg:shrink-0 lg:py-1.5 lg:pr-1.5">
              <div className="lg:flex lg:h-full lg:overflow-hidden lg:rounded-panel lg:bg-canvas lg:shadow-stock">
                <div
                  ref={panelAreaRef}
                  style={{ '--panel-width': `${width}px` } as CSSProperties}
                  className={
                    panelOpen
                      ? 'lg:relative lg:flex lg:h-full lg:w-(--panel-width) lg:max-w-[50vw] lg:flex-col'
                      : 'hidden'
                  }
                >
                  {panelOpen && (
                    <>
                      <PanelResizeHandle
                        width={width}
                        onPreview={previewWidth}
                        onCommit={keepWidth}
                      />
                      <PanelTabs workspaceId={workspaceId} documentId={documentId} />
                    </>
                  )}
                  {/* Panels are drawn here (see SidePanel), one shown at a time. */}
                  {/* Positioned: the panels are stacked here, the front one visible. */}
                  <div ref={setPanelElement} className="lg:relative lg:min-h-0 lg:flex-1" />
                </div>
                {!panelOpen && <PanelRail workspaceId={workspaceId} documentId={documentId} />}
              </div>
              <PanelLauncher workspaceId={workspaceId} documentId={documentId} />
            </div>
          )}

          {searchOpen && (
            <Suspense fallback={null}>
              <SearchDialog workspaceId={workspaceId} onClose={() => setSearchOpen(false)} />
            </Suspense>
          )}

          {showShortcuts && (
            <Suspense fallback={null}>
              <ShortcutsDialog onClose={() => setShowShortcuts(false)} />
            </Suspense>
          )}
        </div>
      </SidePanelContext>
    </PanelsContext>
  )
}

interface SidebarSearchState {
  text: string
  onTextChange: (text: string) => void
  focusRequested: boolean
  onFocused: () => void
}

function Sidebar({
  onNavigate,
  onCollapse,
  search,
}: {
  onNavigate: () => void
  onCollapse?: () => void
  /** "Search this workspace", kept by the shell. */
  search: SidebarSearchState
}) {
  const user = useCurrentUser()
  // The same workspace's navigation on every page (Home too): only the highlight moves.
  const workspaceId = useNavWorkspaceId()
  const base = workspaceId ? `/w/${workspaceId}` : null
  // While searching, the results take the place of the navigation and the folder tree (both
  // stay mounted, hidden, so open folders are still open afterwards).
  const searching = workspaceId !== null && search.text.trim().length > 0

  return (
    <div className="flex h-full flex-col gap-6 px-3 py-4">
      <div className="flex items-center justify-between gap-2 px-2 pt-1">
        <Logo />
        {onCollapse && (
          <IconButton label="Narrow the navigation" size="sm" onClick={onCollapse}>
            <SidebarIcon className="size-4" />
          </IconButton>
        )}
      </div>

      {/* Search in this workspace. Searching every workspace is in the top bar. */}
      {workspaceId && (
        <SidebarSearch workspaceId={workspaceId} onNavigate={onNavigate} {...search} />
      )}

      <nav aria-label="Main" hidden={searching} className="flex flex-col gap-0.5">
        <SidebarLink to="/" icon={<HomeIcon className="size-4" />} onNavigate={onNavigate} end>
          Home
        </SidebarLink>
        {base && (
          <>
            <SidebarLink
              to={base}
              icon={<DocumentIcon className="size-4" />}
              onNavigate={onNavigate}
              end
            >
              Overview
            </SidebarLink>
            <SidebarLink
              to={`${base}/activity`}
              icon={<ActivityIcon className="size-4" />}
              onNavigate={onNavigate}
            >
              Activity
            </SidebarLink>
            <SidebarLink
              to={`${base}/members`}
              icon={<UsersIcon className="size-4" />}
              onNavigate={onNavigate}
            >
              Members
            </SidebarLink>
            <SidebarLink
              to={`${base}/settings`}
              icon={<SettingsIcon className="size-4" />}
              onNavigate={onNavigate}
            >
              Workspace settings
            </SidebarLink>
          </>
        )}
      </nav>

      {workspaceId ? (
        <div hidden={searching} className="contents">
          <DocumentTree key={workspaceId} onNavigate={onNavigate} />
        </div>
      ) : (
        <div className="flex-1" />
      )}

      <NavLink
        to="/settings"
        onClick={onNavigate}
        title="Account settings"
        className={({ isActive }) =>
          cn(
            'mt-auto flex items-center gap-3 rounded-field px-2 py-2 transition-colors',
            isActive ? 'bg-canvas shadow-edge' : 'hover:bg-canvas/70',
          )
        }
      >
        <Avatar id={user.id} name={user.name} email={user.email} />
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-ui font-medium text-ink-strong">
            {user.name ?? user.email}
          </span>
          {user.name && <span className="truncate text-caption text-ink-muted">{user.email}</span>}
        </div>
      </NavLink>
    </div>
  )
}

/** The navigation narrowed to icons. */
function SidebarRail({ onExpand, onSearch }: { onExpand: () => void; onSearch: () => void }) {
  const user = useCurrentUser()
  const workspaceId = useNavWorkspaceId()
  const base = workspaceId ? `/w/${workspaceId}` : null

  return (
    <div className="flex h-full flex-col items-center gap-1 py-4">
      <IconButton label="Show the navigation" onClick={onExpand} className="mb-2">
        <SidebarIcon className="size-5" />
      </IconButton>
      {workspaceId && (
        <IconButton
          label={`Search this workspace (${shortcutLabel('K')})`}
          onClick={onSearch}
          className="mb-2"
        >
          <SearchIcon className="size-5" />
        </IconButton>
      )}
      <nav aria-label="Main" className="flex flex-col items-center gap-1">
        <RailLink to="/" label="Home" icon={<HomeIcon className="size-5" />} end />
        {base && (
          <>
            <RailLink to={base} label="Overview" icon={<DocumentIcon className="size-5" />} end />
            <RailLink
              to={`${base}/activity`}
              label="Activity"
              icon={<ActivityIcon className="size-5" />}
            />
            <RailLink to={`${base}/members`} label="Members" icon={<UsersIcon className="size-5" />} />
            <RailLink
              to={`${base}/settings`}
              label="Workspace settings"
              icon={<SettingsIcon className="size-5" />}
            />
          </>
        )}
      </nav>
      <NavLink
        to="/settings"
        title="Account settings"
        aria-label="Account settings"
        className={({ isActive }) =>
          cn(
            'mt-auto rounded-full p-0.5 transition-colors',
            isActive ? 'ring-2 ring-line-strong ring-inset' : 'hover:bg-canvas/70',
          )
        }
      >
        <Avatar id={user.id} name={user.name} email={user.email} />
      </NavLink>
    </div>
  )
}

function RailLink({
  to,
  label,
  icon,
  end,
}: {
  to: string
  label: string
  icon: ReactNode
  end?: boolean
}) {
  return (
    <NavLink
      to={to}
      end={end}
      title={label}
      aria-label={label}
      className={({ isActive }) =>
        cn(
          'inline-flex size-10 items-center justify-center rounded-field transition-colors',
          isActive
            ? 'bg-canvas text-sky-deep shadow-edge'
            : 'text-ink-muted hover:bg-canvas/70 hover:text-ink-strong',
        )
      }
    >
      {icon}
    </NavLink>
  )
}

function SidebarLink({
  to,
  icon,
  end,
  onNavigate,
  children,
}: {
  to: string
  icon: ReactNode
  end?: boolean
  onNavigate: () => void
  children: ReactNode
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'flex h-9 items-center gap-2.5 rounded-field px-2.5 text-ui whitespace-nowrap transition-colors',
          isActive
            ? 'bg-canvas font-medium text-ink-strong shadow-edge [&>svg]:text-sky-deep'
            : 'text-ink hover:bg-canvas/70 hover:text-ink-strong',
        )
      }
    >
      {icon}
      <span className="min-w-0 truncate">{children}</span>
    </NavLink>
  )
}

/**
 * The context bar: where you are (the workspace, with its switcher, then the path) and your
 * notifications and account.
 */
function TopBar({
  onOpenNav,
  onSearch,
  onShowShortcuts,
}: {
  onOpenNav: () => void
  onSearch: () => void
  onShowShortcuts: () => void
}) {
  const workspaceId = useWorkspaceIdInUrl()
  const onAccountSettings = useMatch('/settings') !== null

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-desk/85 px-3 backdrop-blur sm:px-4">
      <IconButton label="Open navigation" onClick={onOpenNav} className="-ml-1 lg:hidden">
        <MenuIcon className="size-5" />
      </IconButton>

      {/* Where you are: workspace (with the switcher) / folders / page */}
      <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
        <ol className="flex min-w-0 items-center">
          {/* Pulled left by its own padding, so its icon lines up with the page below. */}
          <li className="flex min-w-0 items-center lg:-ml-1">
            <WorkspaceSwitcher />
          </li>
          {workspaceId ? (
            <LocationTrail workspaceId={workspaceId} />
          ) : (
            onAccountSettings && (
              <li className="flex min-w-0 items-center">
                <span aria-hidden="true" className="px-0.5 text-ink-faint">
                  /
                </span>
                <span aria-current="page" className="truncate px-1.5 text-ui text-ink-strong">
                  Account settings
                </span>
              </li>
            )
          )}
        </ol>
      </nav>

      <div className="ml-auto flex shrink-0 items-center gap-1">
        {/* Only while offline or reconnecting. */}
        <ConnectionStatus />
        {/* Search every workspace you belong to. Searching just this workspace is in the
            sidebar. */}
        <button
          type="button"
          onClick={onSearch}
          className="mr-1 hidden h-8 w-56 items-center gap-2 rounded-field bg-canvas px-2.5 text-small text-ink-muted ring-1 ring-line ring-inset transition-colors hover:text-ink-strong hover:ring-line-strong md:flex xl:w-64"
        >
          <SearchIcon className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">Search all workspaces</span>
          <Kbd>{shortcutLabel('F', { shift: true })}</Kbd>
        </button>
        <IconButton label="Search all workspaces" onClick={onSearch} className="md:hidden">
          <SearchIcon className="size-5" />
        </IconButton>
        <NotificationBell />
        <div className="ml-1">
          <AccountMenu onShowShortcuts={onShowShortcuts} />
        </div>
      </div>
    </header>
  )
}

/** Who is signed in, account settings, the shortcut list, and log out. */
function AccountMenu({ onShowShortcuts }: { onShowShortcuts: () => void }) {
  const user = useCurrentUser()
  const logout = useLogout()
  const navigate = useNavigate()

  return (
    <Menu
      label="Account menu"
      // Avatar plus a chevron in a pill, so it reads as a button and not a picture.
      triggerClassName="flex items-center gap-1 rounded-full py-0.5 pr-2 pl-0.5 ring-1 ring-line ring-inset transition-colors hover:bg-canvas/70 hover:ring-line-strong"
      trigger={
        <>
          <Avatar id={user.id} name={user.name} email={user.email} />
          <ChevronDownIcon className="size-3.5 text-ink-muted" />
        </>
      }
      header={
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-ui font-medium text-ink-strong">
            {user.name ?? user.email}
          </span>
          {user.name && <span className="truncate text-caption text-ink-muted">{user.email}</span>}
        </div>
      }
    >
      <MenuItem icon={<SettingsIcon className="size-4" />} onSelect={() => navigate('/settings')}>
        Settings
      </MenuItem>
      <MenuItem icon={<KeyboardIcon className="size-4" />} onSelect={onShowShortcuts}>
        Keyboard shortcuts
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        icon={<LogOutIcon className="size-4" />}
        disabled={logout.isPending}
        onSelect={() => logout.mutate()}
      >
        {logout.isPending ? 'Logging out…' : 'Log out'}
      </MenuItem>
    </Menu>
  )
}
