import type { DocumentType } from "../../generated/prisma/client.js";
import type { DocumentSearchRow, FolderSearchRow } from "./search.repository.js";

export type SearchMatchField = "name" | "content";

export interface DocumentSearchResultDTO {
  id: string;
  name: string;
  type: DocumentType;
  workspaceId: string;
  workspaceName: string;
  folderId: string | null;
  updatedAt: Date;
  matchedIn: SearchMatchField[];
  /** Text around the first content match ("…" marks cut text); null if only the name matched. */
  snippet: string | null;
}

export interface FolderSearchResultDTO {
  id: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
  parentFolderId: string | null;
  updatedAt: Date;
}

export interface SearchResultDTO {
  query: string;
  documents: DocumentSearchResultDTO[];
  folders: FolderSearchResultDTO[];
}

function toSnippet(row: DocumentSearchRow): string | null {
  if (!row.contentMatch || row.snippetText === null || row.snippetStart === null) {
    return null;
  }
  const text = row.snippetText.trim();
  const cutBefore = row.snippetStart > 1;
  const cutAfter = row.snippetStart - 1 + row.snippetText.length < row.textLength;
  return `${cutBefore ? "…" : ""}${text}${cutAfter ? "…" : ""}`;
}

export function toDocumentSearchResultDTO(row: DocumentSearchRow): DocumentSearchResultDTO {
  const matchedIn: SearchMatchField[] = [];
  if (row.nameMatch) matchedIn.push("name");
  if (row.contentMatch) matchedIn.push("content");

  return {
    id: row.id,
    name: row.name,
    type: row.type,
    workspaceId: row.workspaceId,
    workspaceName: row.workspaceName,
    folderId: row.folderId,
    updatedAt: row.updatedAt,
    matchedIn,
    snippet: toSnippet(row),
  };
}

export function toFolderSearchResultDTO(row: FolderSearchRow): FolderSearchResultDTO {
  return {
    id: row.id,
    name: row.name,
    workspaceId: row.workspaceId,
    workspaceName: row.workspaceName,
    parentFolderId: row.parentFolderId,
    updatedAt: row.updatedAt,
  };
}
