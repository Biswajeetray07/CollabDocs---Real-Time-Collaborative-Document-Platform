import { z } from "zod";

/**
 * Maximum serialized content size: 500 KB (measured in UTF-8 bytes).
 * Protects database memory and buffer caches against payload bloat
 * while providing ample room for comprehensive rich-text documents.
 */
const MAX_CONTENT_SERIALIZED_BYTES = 500 * 1024;

/**
 * Validates request payload for updating document content.
 *
 * Safety & Flexibility Invariants:
 * 1. `content`:
 *    - Must be a structured JSON object or array.
 *    - Validates serialization safety and enforces UTF-8 byte boundary (max 500 KB).
 *    - Completely editor-agnostic: does NOT mandate Tiptap, Lexical, Slate, or ProseMirror structures.
 * 2. `revision`:
 *    - Must be a positive integer >= 1.
 *    - Capped at standard PostgreSQL 32-bit signed integer maximum (2,147,483,647).
 * 3. `.strict()`:
 *    - Prevents unknown or malicious extra properties.
 */
export const updateDocumentContentSchema = z.object({
  content: z
    .union([z.record(z.string(), z.unknown()), z.array(z.unknown())], {
      message: "Content must be a structured JSON object or array",
    })
    .refine((val) => {
      try {
        const serialized = JSON.stringify(val);
        return Buffer.byteLength(serialized, "utf8") <= MAX_CONTENT_SERIALIZED_BYTES;
      } catch {
        return false;
      }
    }, {
      message: "Content payload exceeds the maximum allowed size of 500KB",
    }),

  revision: z
    .number("Base revision number is required for concurrency control")
    .int("Revision must be an integer")
    .min(1, "Revision must be at least 1")
    .max(2_147_483_647, "Revision exceeds maximum integer limit"),
}).strict();

export type UpdateDocumentContentInput = z.infer<typeof updateDocumentContentSchema>;
