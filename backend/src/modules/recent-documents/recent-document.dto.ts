import type { RecentDocumentRecord } from "./recent-document.repository.js";

export interface RecentDocumentDTO {
  id: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
  folderId: string | null;
  createdAt: Date;
  /** Last change to the document (content, rename or move). */
  updatedAt: Date;
  /** When the current user last opened it (accurate to about a minute). */
  lastOpenedAt: Date;
}

export function toRecentDocumentDTO(record: RecentDocumentRecord): RecentDocumentDTO {
  const { document } = record;
  return {
    id: document.id,
    name: document.name,
    workspaceId: document.workspaceId,
    workspaceName: document.workspace.name,
    folderId: document.folderId,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
    lastOpenedAt: record.lastOpenedAt,
  };
}
