import type { Folder } from "../../generated/prisma/client.js";

/**
 * Public Data Transfer Object (DTO) for a Folder.
 * Represents the clean API response contract exposed to clients.
 */
export interface FolderDTO {
  id: string;
  workspaceId: string;
  parentFolderId: string | null;
  name: string;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Transforms a raw Prisma Folder database record into a safe public FolderDTO.
 */
export function toFolderDTO(folder: Folder): FolderDTO {
  return {
    id: folder.id,
    workspaceId: folder.workspaceId,
    parentFolderId: folder.parentFolderId,
    name: folder.name,
    createdById: folder.createdById,
    createdAt: folder.createdAt,
    updatedAt: folder.updatedAt,
  };
}

/**
 * Transforms an array of Prisma Folder records into an array of FolderDTOs.
 */
export function toFolderListDTO(folders: Folder[]): FolderDTO[] {
  return folders.map(toFolderDTO);
}
