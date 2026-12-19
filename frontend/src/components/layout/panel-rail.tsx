import type { ReactNode } from 'react'
import { ChatIcon, CloseIcon, CommentIcon, HistoryIcon, SparkleIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { useChatUnread } from '@/features/chat/queries'
import { useOpenThreads } from '@/features/comments/queries'
import { cn } from '@/lib/cn'
import { usePanels, type PanelId } from './panels'

/** Above this a count says "99+". */
const MAX_COUNT = 99

const countText = (count: number) => (count > MAX_COUNT ? `${MAX_COUNT}+` : String(count))

interface PanelPlaceProps {
  workspaceId: string
  /** The open document, if any: its comments and history join the list. */
  documentId: string | null
}

/*
 * The side window (large screens) is one card at the right edge:
 * - nothing open: a slim column of panel buttons (PanelRail);
 * - a panel open: the same buttons as tabs across its top, with a close button (PanelTabs).
 */

type Layout = 'rail' | 'tabs'

/** Nothing open: the panel buttons, one above the other. */
export function PanelRail({ workspaceId, documentId }: PanelPlaceProps) {
  return (
    <aside
      aria-label="Side panels"
      className="hidden h-full w-16 shrink-0 flex-col items-center gap-1.5 bg-surface-soft py-3 lg:flex"
    >
      <PanelButtons workspaceId={workspaceId} documentId={documentId} layout="rail" />
    </aside>
  )
}

/** A panel open: the buttons as tabs along its top edge, and a close button. */
export function PanelTabs({ workspaceId, documentId }: PanelPlaceProps) {
  const { openPanel } = usePanels()

  return (
    // 50px: with the window's 6px top margin, its line meets the top bar's (56px).
    <div className="hidden h-12.5 shrink-0 items-center gap-1 border-b border-line-soft bg-surface-soft px-2 lg:flex">
      <div role="toolbar" aria-label="Side panels" className="flex min-w-0 flex-1 items-center gap-1">
        <PanelButtons workspaceId={workspaceId} documentId={documentId} layout="tabs" />
      </div>
      <IconButton label="Close the side panel" size="sm" onClick={() => openPanel(null)}>
        <CloseIcon className="size-4" />
      </IconButton>
    </div>
  )
}

/** Icon size: larger in the rail, where the buttons stand alone. */
const iconSize = (layout: Layout) => (layout === 'rail' ? 'size-6' : 'size-5')

function PanelButtons({ workspaceId, documentId, layout }: PanelPlaceProps & { layout: Layout }) {
  const unread = useChatUnread(workspaceId).data ?? 0

  return (
    <>
      <PanelButton
        id="assistant"
        name="Assistant"
        label="Assistant"
        icon={<SparkleIcon className={iconSize(layout)} />}
        layout={layout}
      />
      {layout === 'rail' ? (
        <span aria-hidden="true" className="my-1.5 h-px w-8 bg-line" />
      ) : (
        <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-line" />
      )}
      <PanelButton
        id="chat"
        name="Team chat"
        label={unread > 0 ? `Team chat, ${unread} unread` : 'Team chat'}
        icon={<ChatIcon className={iconSize(layout)} />}
        badge={unread > 0 ? { text: countText(unread), tone: 'alert' } : null}
        layout={layout}
      />
      {documentId && (
        <DocumentPanelButtons workspaceId={workspaceId} documentId={documentId} layout={layout} />
      )}
    </>
  )
}

function DocumentPanelButtons({
  workspaceId,
  documentId,
  layout,
}: {
  workspaceId: string
  documentId: string
  layout: Layout
}) {
  const open = useOpenThreads(workspaceId, documentId).data?.threads.length ?? 0

  return (
    <>
      <PanelButton
        id="comments"
        name="Comments"
        label={open > 0 ? `Comments, ${open} open` : 'Comments'}
        icon={<CommentIcon className={iconSize(layout)} />}
        badge={open > 0 ? { text: countText(open), tone: 'quiet' } : null}
        layout={layout}
      />
      <PanelButton
        id="versions"
        name="History"
        label="Version history"
        icon={<HistoryIcon className={iconSize(layout)} />}
        layout={layout}
      />
    </>
  )
}

interface PanelButtonProps {
  id: PanelId
  /** Shown beside the icon on the open tab. */
  name: string
  /** Accessible name and tooltip (with any count). */
  label: string
  icon: ReactNode
  badge?: { text: string; tone: 'alert' | 'quiet' } | null
  layout: Layout
}

function PanelButton({ id, name, label, icon, badge, layout }: PanelButtonProps) {
  const { panel, togglePanel, openPanel } = usePanels()
  const open = panel === id
  const asTab = layout === 'tabs'

  return (
    <button
      type="button"
      // A tab switches to its panel; the rail's buttons open and close.
      onClick={() => (asTab ? openPanel(id) : togglePanel(id))}
      aria-pressed={open}
      aria-label={label}
      title={label}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center gap-1.5 rounded-field transition-colors',
        asTab ? 'h-9' : 'size-11',
        asTab && (open ? 'px-2.5' : 'w-9'),
        open
          ? 'bg-canvas text-ink-strong ring-1 ring-line ring-inset'
          : 'text-ink-muted hover:bg-canvas/70 hover:text-ink-strong',
      )}
    >
      {icon}
      {asTab && open && <span className="truncate text-small font-semibold">{name}</span>}
      {badge && (
        <span
          aria-hidden="true"
          className={cn(
            'absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-[0.625rem] leading-none font-semibold ring-2 ring-surface-soft',
            badge.tone === 'alert' ? 'bg-coral-deep text-white' : 'bg-ink-strong text-canvas',
          )}
        >
          {badge.text}
        </span>
      )}
    </button>
  )
}

/**
 * Small screens have no side window: a round button in the corner lists the panels instead
 * (hidden while one is open, as the panel then covers the page).
 */
export function PanelLauncher({ workspaceId, documentId }: PanelPlaceProps) {
  const { panel, openPanel } = usePanels()
  const unread = useChatUnread(workspaceId).data ?? 0

  if (panel) return null

  return (
    <div className="fixed right-4 bottom-4 z-30 lg:hidden">
      <Menu
        label={unread > 0 ? `Panels, ${unread} unread in team chat` : 'Panels'}
        align="end"
        triggerClassName="relative flex size-12 items-center justify-center rounded-full bg-ink-strong text-canvas shadow-popover transition-transform active:scale-95"
        trigger={
          <>
            <ChatIcon className="size-5" />
            {unread > 0 && (
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 size-3 rounded-full bg-coral-deep ring-2 ring-canvas"
              />
            )}
          </>
        }
      >
        <MenuItem icon={<SparkleIcon className="size-4" />} onSelect={() => openPanel('assistant')}>
          Assistant
        </MenuItem>
        <MenuItem icon={<ChatIcon className="size-4" />} onSelect={() => openPanel('chat')}>
          <span className="flex-1">Team chat</span>
          {unread > 0 && <MenuCount text={countText(unread)} alert />}
        </MenuItem>
        {documentId && <DocumentMenuItems workspaceId={workspaceId} documentId={documentId} />}
      </Menu>
    </div>
  )
}

function DocumentMenuItems({ workspaceId, documentId }: { workspaceId: string; documentId: string }) {
  const { openPanel } = usePanels()
  const open = useOpenThreads(workspaceId, documentId).data?.threads.length ?? 0

  return (
    <>
      <MenuSeparator />
      <MenuItem icon={<CommentIcon className="size-4" />} onSelect={() => openPanel('comments')}>
        <span className="flex-1">Comments</span>
        {open > 0 && <MenuCount text={countText(open)} />}
      </MenuItem>
      <MenuItem icon={<HistoryIcon className="size-4" />} onSelect={() => openPanel('versions')}>
        Version history
      </MenuItem>
    </>
  )
}

function MenuCount({ text, alert = false }: { text: string; alert?: boolean }) {
  return (
    <span
      className={cn(
        'rounded-full px-1.5 font-mono text-micro font-semibold',
        alert ? 'bg-coral-deep text-white' : 'bg-surface-soft text-ink-muted',
      )}
    >
      {text}
    </span>
  )
}
