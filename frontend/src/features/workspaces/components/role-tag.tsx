import { Tag } from '@/components/ui/tag'
import { roleLabels, roleTones } from '../permissions'
import type { WorkspaceRole } from '../types'

/** "Owner", "Admin", "Editor" or "Viewer" in its fixed colour. */
export function RoleTag({ role, className }: { role: WorkspaceRole; className?: string }) {
  return (
    <Tag tone={roleTones[role]} className={className}>
      {roleLabels[role]}
    </Tag>
  )
}
