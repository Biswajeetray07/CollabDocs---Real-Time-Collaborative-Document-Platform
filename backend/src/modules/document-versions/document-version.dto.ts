/**
 * User attribution metadata embedded inside version DTOs.
 * Sanitized profile preventing exposure of sensitive internal data.
 */
export interface VersionCreatorDTO {
  id: string;
  email: string;
  name: string | null;
}

/**
 * How a version came to exist:
 * - MANUAL: a user saved it.
 * - AUTO: kept automatically, the content before the last editing session (or before a
 *   restore). At most one per document; each new one replaces it.
 * - RESTORE: written by restoring an older version.
 */
export type DocumentVersionKindDTO = "MANUAL" | "AUTO" | "RESTORE";

/**
 * Public DTO for listing version history items.
 *
 * Performance Invariant:
 * Deliberately OMITS the full `content` JSON to keep listing payloads lightweight
 * and avoid memory bloat when retrieving document history.
 */
export interface DocumentVersionSummaryDTO {
  id: string;
  documentId: string;
  versionNumber: number;
  kind: DocumentVersionKindDTO;
  name: string | null;
  createdById: string | null;
  createdBy: VersionCreatorDTO | null;
  createdAt: Date;
}

/**
 * Public DTO for single version detail.
 * Includes full point-in-time structured JSON `content`.
 */
export interface DocumentVersionDTO {
  id: string;
  documentId: string;
  versionNumber: number;
  kind: DocumentVersionKindDTO;
  name: string | null;
  content: unknown;
  createdById: string | null;
  createdBy: VersionCreatorDTO | null;
  createdAt: Date;
}

/**
 * Minimal database record contract for version summaries.
 * Keeps DTO layer independent from Prisma-generated types.
 * `kind` and `name` are optional so records without them map to MANUAL / null.
 */
export interface RawDocumentVersionSummaryRecord {
  id: string;
  documentId: string;
  versionNumber: number;
  kind?: DocumentVersionKindDTO;
  name?: string | null;
  createdById: string | null;
  createdBy?: {
    id: string;
    email: string;
    name: string | null;
  } | null;
  createdAt: Date;
}

/**
 * Minimal database record contract for full version details.
 */
export interface RawDocumentVersionRecord extends RawDocumentVersionSummaryRecord {
  content: unknown;
}

/**
 * Helper to safely map user attribution.
 */
function toVersionCreatorDTO(
  creator?: { id: string; email: string; name: string | null } | null,
): VersionCreatorDTO | null {
  if (!creator) return null;
  return {
    id: creator.id,
    email: creator.email,
    name: creator.name,
  };
}

/**
 * Transforms a raw version record into a safe, lightweight DocumentVersionSummaryDTO.
 */
export function toDocumentVersionSummaryDTO(
  record: RawDocumentVersionSummaryRecord,
): DocumentVersionSummaryDTO {
  return {
    id: record.id,
    documentId: record.documentId,
    versionNumber: record.versionNumber,
    kind: record.kind ?? "MANUAL",
    name: record.name ?? null,
    createdById: record.createdById,
    createdBy: toVersionCreatorDTO(record.createdBy),
    createdAt: record.createdAt,
  };
}

/**
 * Transforms an array of raw version summary records into DocumentVersionSummaryDTOs.
 */
export function toDocumentVersionSummaryListDTO(
  records: RawDocumentVersionSummaryRecord[],
): DocumentVersionSummaryDTO[] {
  return records.map(toDocumentVersionSummaryDTO);
}

/**
 * Transforms a raw version record into a complete DocumentVersionDTO (with content).
 */
export function toDocumentVersionDTO(
  record: RawDocumentVersionRecord,
): DocumentVersionDTO {
  return {
    id: record.id,
    documentId: record.documentId,
    versionNumber: record.versionNumber,
    kind: record.kind ?? "MANUAL",
    name: record.name ?? null,
    content: record.content,
    createdById: record.createdById,
    createdBy: toVersionCreatorDTO(record.createdBy),
    createdAt: record.createdAt,
  };
}
