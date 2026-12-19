import { Dialog } from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import { shortcutLabel } from '@/lib/platform'

interface Shortcut {
  keys: string
  does: string
}

const GROUPS: Array<{ title: string; shortcuts: Shortcut[] }> = [
  {
    title: 'Anywhere',
    shortcuts: [
      { keys: shortcutLabel('K'), does: 'Search this workspace' },
      { keys: shortcutLabel('F', { shift: true }), does: 'Search all workspaces' },
      { keys: '?', does: 'Show these shortcuts' },
      { keys: 'Esc', does: 'Close a dialog or menu, or clear the search' },
    ],
  },
  {
    title: 'In a document',
    shortcuts: [
      { keys: shortcutLabel('M', { alt: true }), does: 'Comment on the selection or line' },
      { keys: shortcutLabel('B'), does: 'Bold' },
      { keys: shortcutLabel('I'), does: 'Italic' },
      { keys: shortcutLabel('U'), does: 'Underline' },
      { keys: shortcutLabel('Z'), does: 'Undo your last change' },
      { keys: shortcutLabel('Z', { shift: true }), does: 'Redo' },
    ],
  },
]

/** The keyboard shortcuts, opened with "?" or from the account menu. Loaded on first use. */
export default function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} title="Keyboard shortcuts">
      <div className="flex flex-col gap-5">
        {GROUPS.map((group) => (
          <section key={group.title} className="flex flex-col gap-2">
            <h3 className="font-mono text-caption font-medium tracking-widest text-ink-faint uppercase">
              {group.title}
            </h3>
            <dl className="flex flex-col">
              {group.shortcuts.map((shortcut) => (
                <div
                  key={shortcut.does}
                  className="flex items-center justify-between gap-4 border-b border-line-soft py-2 last:border-b-0"
                >
                  <dt className="min-w-0 truncate text-small text-ink">{shortcut.does}</dt>
                  <dd>
                    <Kbd>{shortcut.keys}</Kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  )
}
