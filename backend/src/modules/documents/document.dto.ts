import type { DocumentRole, DocumentType } from "../../generated/prisma/client.js";

export type { DocumentRole, DocumentType };

/**
 * Public Data Transfer Object (DTO) for a Document.
 * Represents the clean API response contract exposed to clients.
 */
export interface DocumentDTO {
  id: string;
  workspaceId: string;
  folderId: string | null;
  name: string;
  /** Decides the screen it opens in. */
  type: DocumentType;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Minimal record shape required for DTO mapping.
 * Keeps the DTO layer strictly independent of ORM/Prisma types.
 */
export interface DocumentRecord {
  id: string;
  workspaceId: string;
  folderId: string | null;
  name: string;
  type: DocumentType;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Transforms a document database record into a safe public DocumentDTO.
 */
export function toDocumentDTO(doc: DocumentRecord): DocumentDTO {
  return {
    id: doc.id,
    workspaceId: doc.workspaceId,
    folderId: doc.folderId,
    name: doc.name,
    type: doc.type,
    createdById: doc.createdById,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Transforms an array of document database records into an array of DocumentDTOs.
 */
export function toDocumentListDTO(docs: DocumentRecord[]): DocumentDTO[] {
  return docs.map(toDocumentDTO);
}

/**
 * Safe public user reference embedded inside SharedWithMeItemDTO.
 * Sanitized profile preventing exposure of sensitive internal data.
 */
export interface SharedWithMeUserDTO {
  id: string;
  name: string | null;
  email: string;
}

/**
 * Public Data Transfer Object (DTO) for a document directly shared with a user.
 */
export interface SharedWithMeItemDTO {
  documentId: string;
  workspaceId: string;
  name: string;
  type: DocumentType;
  /** The document's creator (Document.createdBy). Not workspace ownership; carries no permissions. */
  owner: SharedWithMeUserDTO;
  /** Who created the override; null if that account was deleted. */
  sharedBy: SharedWithMeUserDTO | null;
  /** The override role, which is the recipient's effective permission (only active overrides are listed). */
  permission: DocumentRole;
  sharedAt: Date;
  updatedAt: Date;
}

/**
 * Paginated API response DTO for the Shared With Me endpoint.
 */
export interface PaginatedSharedWithMeDTO {
  documents: SharedWithMeItemDTO[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export type SharedWithMeResponseDTO = PaginatedSharedWithMeDTO;

/**
 * Minimal database record contract for shared-with-me items.
 * Keeps the DTO layer independent from ORM/Prisma types while accepting
 * repository query results directly.
 */
export interface RawSharedWithMeRecord {
  documentId: string;
  role: DocumentRole;
  createdAt: Date;

  document: {
    id: string;
    workspaceId: string;
    name: string;
    type: DocumentType;
    updatedAt: Date;

    createdBy: {
      id: string;
      name: string | null;
      email: string;
    };
  };

  sharedBy: {
    id: string;
    name: string | null;
    email: string;
  } | null;
}

/**
 * Transforms a raw database shared document record into a safe public SharedWithMeItemDTO.
 */
export function toSharedWithMeItemDTO(
  record: RawSharedWithMeRecord,
): SharedWithMeItemDTO {
  return {
    documentId: record.document.id,
    workspaceId: record.document.workspaceId,
    name: record.document.name,
    type: record.document.type,
    owner: {
      id: record.document.createdBy.id,
      name: record.document.createdBy.name,
      email: record.document.createdBy.email,
    },
    sharedBy: record.sharedBy
      ? {
          id: record.sharedBy.id,
          name: record.sharedBy.name,
          email: record.sharedBy.email,
        }
      : null,
    permission: record.role,
    sharedAt: record.createdAt,
    updatedAt: record.document.updatedAt,
  };
}

/**
 * Transforms an array of raw shared document records into an array of SharedWithMeItemDTOs.
 */
export function toSharedWithMeListDTO(
  records: RawSharedWithMeRecord[],
): SharedWithMeItemDTO[] {
  return records.map(toSharedWithMeItemDTO);
}

/**
 * Transforms an array of raw shared document records and pagination parameters into a PaginatedSharedWithMeDTO.
 */
export function toPaginatedSharedWithMeDTO(
  records: RawSharedWithMeRecord[],
  total: number,
  page: number,
  limit: number,
): PaginatedSharedWithMeDTO {
  return {
    documents: toSharedWithMeListDTO(records),
    total,
    page,
    limit,
    totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
  };
}

