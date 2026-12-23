export type WorkspaceRole = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";

export type DocumentRole = "VIEWER" | "COMMENTER" | "EDITOR";

export type EffectiveAccess =
  | "ADMINISTRATOR"
  | "VIEWER"
  | "COMMENTER"
  | "EDITOR";

export type AccessSource = "WORKSPACE" | "DOCUMENT";

/**
 * Public DTO representing a workspace member's access state on a specific document.
 * Exposes all information needed by the "Manage Access" UI:
 * - workspace baseline authority (workspaceRole)
 * - explicit document role override if any (documentRole, null if inherited)
 * - effective resolved permission (effectiveAccess)
 * - whether access is inherited or an explicit override (accessSource)
 */
export interface DocumentMemberAccessDTO {
  userId: string;
  email: string;
  name: string | null;
  workspaceRole: WorkspaceRole;
  documentRole: DocumentRole | null;
  effectiveAccess: EffectiveAccess;
  accessSource: AccessSource;
}

/**
 * The authenticated user's own access to one document (GET .../access/me): their permission,
 * where it comes from, and what it allows. Lets clients show only the actions the server will
 * accept; every action is still authorized on its own request.
 */
export interface MyDocumentAccessDTO {
  workspaceRole: WorkspaceRole;
  /** Their document-level override, or null if access is inherited (always null for OWNER/ADMIN). */
  documentRole: DocumentRole | null;
  effectiveAccess: EffectiveAccess;
  accessSource: AccessSource;
  canRead: boolean;
  canComment: boolean;
  canEdit: boolean;
  /** May open the access list and share (within the sharing policy). */
  canShare: boolean;
  /** May change or remove any member's document access (OWNER/ADMIN). */
  canManageAccess: boolean;
  canRename: boolean;
  canMove: boolean;
  canDelete: boolean;
}

/**
 * Public DTO representing an explicit DocumentAccess record returned from mutations.
 */
export interface DocumentAccessDTO {
  id: string;
  documentId: string;
  userId: string;
  role: DocumentRole;
  /** Original sharer (the actor who created the override); never changes on updates. */
  sharedById: string | null;
  /** Actor who most recently changed the role; null if the override was never modified. */
  lastModifiedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Minimal record shape required for DTO mapping.
 * Keeps the DTO layer strictly independent of Prisma-generated types.
 */
export interface RawDocumentAccessRecord {
  id: string;
  documentId: string;
  userId: string;
  role: DocumentRole;
  sharedById?: string | null;
  lastModifiedById?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Transforms a raw database record into a safe public DocumentAccessDTO.
 */
export function toDocumentAccessDTO(
  record: RawDocumentAccessRecord,
): DocumentAccessDTO {
  return {
    id: record.id,
    documentId: record.documentId,
    userId: record.userId,
    role: record.role,
    sharedById: record.sharedById ?? null,
    lastModifiedById: record.lastModifiedById ?? null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}
