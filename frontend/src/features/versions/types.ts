/**
 * How a version came to exist:
 * - MANUAL: someone saved it (optionally named);
 * - AUTO: kept automatically, the content before the last editing session or before a
 *   restore ("Before last editing session"). Only one; each new one replaces it;
 * - RESTORE: written by restoring an older version ("Restored from version N").
 */
export type VersionKind = 'MANUAL' | 'AUTO' | 'RESTORE'

export interface VersionPerson {
  id: string
  email: string
  name: string | null
}

/** One version in the history list (no content). */
export interface VersionSummary {
  id: string
  documentId: string
  versionNumber: number
  kind: VersionKind
  name: string | null
  createdById: string | null
  /** null if that account was deleted (or for automatic versions). */
  createdBy: VersionPerson | null
  createdAt: string
}

/** One version with its content (the editor's stored JSON). */
export interface DocumentVersion extends VersionSummary {
  content: unknown
}

/** What the server deleted (DELETE …/versions/:n). */
export interface DeletedVersion {
  versionNumber: number
  kind: VersionKind
  name: string | null
}

export interface RestoreResult {
  /** The version the restore wrote ("Restored from version N"). */
  version: DocumentVersion
}

/** The server's limit, also enforced by the form. */
export const MAX_VERSION_NAME_LENGTH = 100

/**
 * Saved versions the server keeps per document (MAX_SAVED_VERSIONS_PER_DOCUMENT); over it, the
 * oldest unnamed ones are removed. Shown in the panel only.
 */
export const MAX_SAVED_VERSIONS = 100

/** Versions loaded per page of the history list. */
export const VERSIONS_PAGE_SIZE = 20
