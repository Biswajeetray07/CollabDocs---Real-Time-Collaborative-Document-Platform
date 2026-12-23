export interface PrdPerson {
  id: string
  name: string | null
  email: string
}

/** What a PRD has beside its text (backend prd.dto.ts). Every PRD endpoint answers with it. */
export interface PrdDetails {
  /** Who is responsible; null when nobody is, or they left the workspace. */
  owner: PrdPerson | null
  /** YYYY-MM-DD. */
  targetDate: string | null
  /** Someone waits for an approval. `by` is null if that account was deleted. */
  reviewRequest: { by: PrdPerson | null; at: string } | null
  approval: {
    by: PrdPerson | null
    at: string
    /** The version saved when it was approved. */
    versionNumber: number
    /** The text is no longer what was approved. */
    editedSince: boolean
  } | null
}

/** Only what is given changes; null clears it. */
export interface PrdChanges {
  ownerId?: string | null
  targetDate?: string | null
}
