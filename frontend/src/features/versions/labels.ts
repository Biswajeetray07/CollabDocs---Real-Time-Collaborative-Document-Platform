import type { Tone } from '@/components/ui/tone'
import type { VersionKind, VersionSummary } from './types'

/** Its name, else what it is ("Version 4"). */
export function versionTitle(version: VersionSummary): string {
  if (version.name) return version.name
  return version.kind === 'AUTO' ? 'Automatic version' : `Version ${version.versionNumber}`
}

/** Who saved it; automatic versions were saved by no one. */
export function versionAuthor(version: VersionSummary): string {
  if (version.createdBy) return version.createdBy.name?.trim() || version.createdBy.email
  return version.kind === 'AUTO' ? 'Saved automatically' : 'Deleted account'
}

/** A tag for the kinds that are not plain saves. */
export const versionKindTags: Record<VersionKind, { label: string; tone: Tone } | null> = {
  MANUAL: null,
  AUTO: { label: 'Automatic', tone: 'grey' },
  RESTORE: { label: 'Restore', tone: 'sky' },
}
