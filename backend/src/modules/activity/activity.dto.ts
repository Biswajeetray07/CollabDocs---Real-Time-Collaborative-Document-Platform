import type { ActivityEventType } from "../../generated/prisma/client.js";
import type { ActivityRecord } from "./activity.repository.js";

export interface ActivityUserDTO {
  id: string;
  name: string | null;
}

export interface ActivityEventDTO {
  id: string;
  type: ActivityEventType;
  createdAt: Date;
  /** Who did it; null if that account has since been deleted. */
  actor: ActivityUserDTO | null;
  /** The member an event is about (joined, removed, role changed...); null otherwise. */
  subjectUser: ActivityUserDTO | null;
  /** Set while the document/folder still exists, so the UI can link to it. */
  documentId: string | null;
  folderId: string | null;
  /** Snapshots and details, e.g. documentName, oldName/newName, role/previousRole. */
  data: Record<string, unknown>;
}

export interface PaginatedActivityDTO {
  items: ActivityEventDTO[];
  nextCursor: string | null;
  hasMore: boolean;
}

export function toActivityEventDTO(record: ActivityRecord): ActivityEventDTO {
  return {
    id: record.id,
    type: record.type,
    createdAt: record.createdAt,
    actor: record.actor ? { id: record.actor.id, name: record.actor.name } : null,
    subjectUser: record.subjectUser
      ? { id: record.subjectUser.id, name: record.subjectUser.name }
      : null,
    documentId: record.documentId,
    folderId: record.folderId,
    data:
      typeof record.data === "object" && record.data !== null && !Array.isArray(record.data)
        ? (record.data as Record<string, unknown>)
        : {},
  };
}
