import type { BlogPostRecord } from "./blog.repository.js";

/** What people in the workspace see of a post, beside its title and text. */
export interface BlogDetailsDTO {
  summary: string;
  tags: string[];
  /** Name of the person who created the post; null if they never gave one. */
  author: string | null;
  /** An editor waits for it to be published. `by` is null if that account was deleted. */
  publishRequest: { by: string | null; at: Date } | null;
  /** null while it is not public. */
  published: {
    /** Its page is /blog/<slug>. */
    slug: string;
    by: string | null;
    /** When it was first published, and when readers last got a new text. */
    at: Date;
    updatedAt: Date;
    /** Readers see something else than the post as it is now. */
    editedSince: boolean;
  } | null;
}

const personName = (person: { name: string | null; email: string } | null): string | null =>
  person && (person.name ?? person.email);

export function toBlogDetailsDTO(post: BlogPostRecord, editedSince: boolean): BlogDetailsDTO {
  const { blogDetails: details, publishedPost: published } = post;
  return {
    summary: details?.summary ?? "",
    tags: details?.tags ?? [],
    author: post.createdBy.name,
    publishRequest: details?.publishRequestedAt
      ? { by: personName(details.publishRequestedBy), at: details.publishRequestedAt }
      : null,
    published:
      published && details?.slug
        ? {
            slug: details.slug,
            by: personName(published.publishedBy),
            at: published.publishedAt,
            updatedAt: published.updatedAt,
            editedSince,
          }
        : null,
  };
}
