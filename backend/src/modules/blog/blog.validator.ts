import { z } from "zod";

export const blogParamsSchema = z.object({
  workspaceId: z.string().uuid("Invalid workspace ID format"),
  documentId: z.string().uuid("Invalid document ID format"),
});

export type BlogParamsInput = z.infer<typeof blogParamsSchema>;

/** A public address, as blog.slug.ts makes them. */
export const publicPostParamsSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{1,100}$/, "Invalid post address"),
});

export type PublicPostParamsInput = z.infer<typeof publicPostParamsSchema>;

/** The frontend keeps to the same limits (frontend/src/features/blog/types.ts). */
export const MAX_SUMMARY_LENGTH = 300;
export const MAX_TAGS = 5;
export const MAX_TAG_LENGTH = 30;

const tagSchema = z
  .string()
  .trim()
  .min(1, "A tag cannot be empty")
  .max(MAX_TAG_LENGTH, `A tag can have at most ${MAX_TAG_LENGTH} characters`);

/** Only what is sent changes; tags are always sent as the whole list. */
export const updateBlogSchema = z
  .object({
    summary: z
      .string()
      .trim()
      .max(MAX_SUMMARY_LENGTH, `The summary can have at most ${MAX_SUMMARY_LENGTH} characters`)
      .optional(),
    tags: z
      .array(tagSchema)
      .max(MAX_TAGS, `A post can have at most ${MAX_TAGS} tags`)
      .refine((tags) => new Set(tags.map((tag) => tag.toLowerCase())).size === tags.length, {
        message: "Each tag can be used once",
      })
      .optional(),
  })
  .strict()
  .refine((input) => input.summary !== undefined || input.tags !== undefined, {
    message: "Nothing to change",
  });

export type UpdateBlogInput = z.infer<typeof updateBlogSchema>;
