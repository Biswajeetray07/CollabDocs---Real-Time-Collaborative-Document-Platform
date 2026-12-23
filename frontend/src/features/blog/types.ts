/** What a blog post has beside its title and text (backend blog.dto.ts). */
export interface BlogDetails {
  /** Shown under the title; empty when there is none. */
  summary: string
  tags: string[]
  /** Name of the person who created the post, if they gave one. */
  author: string | null
  /** An editor waits for it to be published. `by` is null if that account was deleted. */
  publishRequest: { by: string | null; at: string } | null
  /** null while it is not public. */
  published: {
    /** Its page is /blog/<slug>. */
    slug: string
    by: string | null
    /** When it was first published, and when readers last got a new text. */
    at: string
    updatedAt: string
    /** Readers see something else than the post as it is now. */
    editedSince: boolean
  } | null
}

/** Only what is given changes; tags are sent as the whole list. */
export interface BlogChanges {
  summary?: string
  tags?: string[]
}

/** GET /api/blog/:slug: all a reader without an account gets. */
export interface PublicPost {
  title: string
  summary: string
  tags: string[]
  /** Editor JSON. */
  content: unknown
  author: string | null
  publishedAt: string
  updatedAt: string
}

/** The server keeps to the same limits (backend blog.validator.ts). */
export const MAX_SUMMARY_LENGTH = 300
export const MAX_TAGS = 5
export const MAX_TAG_LENGTH = 30
