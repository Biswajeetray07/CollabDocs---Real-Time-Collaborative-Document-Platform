/**
 * Public Data Transfer Object (DTO) for DocumentContent.
 *
 * Strict Information Hiding:
 * Exposes only what client editors actually need:
 * - `documentId`: The target document identifier
 * - `content`: The editor-agnostic structured JSON content
 * - `revision`: The numeric revision for Optimistic Concurrency Control (OCC)
 * - `createdAt`: Timestamp when content was first initialized
 * - `updatedAt`: Timestamp of the latest content revision
 *
 * Internal database details (such as the content table's surrogate primary key `id`)
 * are deliberately omitted to avoid leaking storage implementation details.
 */
export interface DocumentContentDTO {
  documentId: string;
  content: unknown;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Minimal database record shape required for DTO mapping.
 * Keeps the DTO layer strictly independent of Prisma-generated types.
 */
export interface RawDocumentContentRecord {
  id?: string;
  documentId: string;
  content: unknown;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Transforms an internal database record into a clean, public DocumentContentDTO.
 */
export function toDocumentContentDTO(
  record: RawDocumentContentRecord,
): DocumentContentDTO {
  return {
    documentId: record.documentId,
    content: record.content,
    revision: record.revision,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}
