import { z } from "zod";

/**
 * Maximum 32-bit signed integer value in PostgreSQL (2,147,483,647).
 * Reused from DocumentContent revision boundaries to prevent integer overflow.
 */
const MAX_SAFE_INTEGER = 2_147_483_647;

/** Longest version name accepted. */
export const MAX_VERSION_NAME_LENGTH = 100;

/**
 * Most saved versions (MANUAL and RESTORE) one document keeps; the single AUTO version is not
 * counted. Over it, the oldest versions nobody named are removed; versions a person named never
 * are (see DocumentVersionRepository.findVersionsToPrune). Change this one value to change the policy.
 */
export const MAX_SAVED_VERSIONS_PER_DOCUMENT = 100;

/**
 * Optional OCC boundary. Live (real-time) documents change revision every few seconds, so
 * clients editing live omit it; a client that read the content over REST may still send it.
 */
const optionalExpectedRevision = z
  .number({ message: "Expected revision must be a number" })
  .int("Expected revision must be an integer")
  .min(1, "Expected revision must be at least 1")
  .max(MAX_SAFE_INTEGER, "Expected revision exceeds maximum integer limit")
  .optional();

/**
 * Validates request payload for creating an explicit version checkpoint.
 *
 * Invariants:
 * 1. Does NOT accept `content`. The server saves the live session first, then reads the
 *    authoritative current content from PostgreSQL `DocumentContent`.
 * 2. `expectedRevision` is optional; when sent, a different current revision is a 409.
 * 3. `name` is an optional label ("Final draft"); blank means none.
 * 4. `.strict()` rejects unexpected extra fields.
 */
export const createVersionSchema = z
  .object({
    expectedRevision: optionalExpectedRevision,
    name: z
      .string({ message: "Version name must be a string" })
      .trim()
      .max(MAX_VERSION_NAME_LENGTH, `Version name cannot exceed ${MAX_VERSION_NAME_LENGTH} characters`)
      .transform((name) => (name.length > 0 ? name : undefined))
      .optional(),
  })
  .strict();

export type CreateVersionInput = z.infer<typeof createVersionSchema>;

/**
 * Validates request payload for restoring a historical version.
 *
 * Invariants:
 * 1. Does NOT accept content. The server retrieves content directly from the requested `DocumentVersion`.
 * 2. `expectedRevision` is optional; when sent, a different current revision is a 409. The
 *    content being replaced is always kept as the automatic version, so nothing is lost.
 * 3. `.strict()` rejects unexpected extra fields.
 */
export const restoreVersionSchema = z
  .object({
    expectedRevision: optionalExpectedRevision,
  })
  .strict();

export type RestoreVersionInput = z.infer<typeof restoreVersionSchema>;

/**
 * Validates route parameters for endpoints using `:documentId`.
 */
export const documentIdParamSchema = z
  .object({
    documentId: z
      .string({ message: "Document ID is required" })
      .uuid("Invalid document ID format"),
  });

export type DocumentIdParamInput = z.infer<typeof documentIdParamSchema>;

/**
 * Validates route parameters for endpoints using `:documentId` and `:versionNumber`.
 *
 * Invariants:
 * 1. Explicitly validates both parent documentId and versionNumber.
 * 2. URL versionNumber string is safely coerced into a positive integer >= 1.
 * 3. Rejects negative numbers, zero, floats, non-numeric strings, and overflow values.
 */
export const versionNumberParamSchema = z
  .object({
    documentId: z
      .string({ message: "Document ID is required" })
      .uuid("Invalid document ID format"),
    versionNumber: z.coerce
      .number({ message: "Version number must be a valid number" })
      .int("Version number must be an integer")
      .min(1, "Version number must be a positive integer (at least 1)")
      .max(MAX_SAFE_INTEGER, "Version number exceeds maximum integer limit"),
  });

export type VersionNumberParamInput = z.infer<typeof versionNumberParamSchema>;

/** API-03A: page size used when a version listing does not specify `limit`. */
export const DEFAULT_LIST_VERSIONS_LIMIT = 20;

/**
 * Validates query parameters for listing versions.
 * API-03A: `limit` defaults to 20 (max 100) and `offset` to 0, so omitting them returns the
 * newest page instead of the entire version history.
 */
export const listVersionsQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int("Limit must be an integer")
      .min(1, "Limit must be at least 1")
      .max(100, "Limit cannot exceed 100")
      .default(DEFAULT_LIST_VERSIONS_LIMIT),
    offset: z.coerce
      .number()
      .int("Offset must be an integer")
      .min(0, "Offset cannot be negative")
      .default(0),
  });

export type ListVersionsQueryInput = z.infer<typeof listVersionsQuerySchema>;

