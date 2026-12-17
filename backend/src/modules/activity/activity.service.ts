import { activityRepository } from "./activity.repository.js";
import { toActivityEventDTO, type PaginatedActivityDTO } from "./activity.dto.js";
import type {
  ActivitySink,
  DocumentSnapshot,
  FolderSnapshot,
  RecordActivityInput,
} from "./activity.recorder.js";
import type { ListActivityQueryInput } from "./activity.validator.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { getMembershipOrThrow } from "../memberships/membership.guard.js";
import { decodeTimestampIdCursor, encodeTimestampIdCursor } from "../../lib/pagination-cursor.js";

/** Stores activity in PostgreSQL (the sink installed at startup) and serves the feed. */
export class ActivityService implements ActivitySink {
  /** Stores the event, filling in `documentName` / `folderName` from the live rows if missing. */
  async record(input: RecordActivityInput): Promise<void> {
    const data: Record<string, unknown> = { ...(input.data ?? {}) };

    if (input.documentId && data.documentName === undefined) {
      const document = await activityRepository.findDocumentSnapshot(
        input.workspaceId,
        input.documentId,
      );
      if (document) data.documentName = document.name;
    }
    if (input.folderId && data.folderName === undefined) {
      const folder = await activityRepository.findFolderSnapshot(input.workspaceId, input.folderId);
      if (folder) data.folderName = folder.name;
    }

    await activityRepository.create({ ...input, data });
  }

  async documentSnapshot(workspaceId: string, documentId: string): Promise<DocumentSnapshot | null> {
    return activityRepository.findDocumentSnapshot(workspaceId, documentId);
  }

  async folderSnapshot(workspaceId: string, folderId: string): Promise<FolderSnapshot | null> {
    return activityRepository.findFolderSnapshot(workspaceId, folderId);
  }

  /**
   * One page of the workspace's feed, newest first. Any member may read it (every member can
   * read every document); a non-member gets 404 "Workspace not found".
   */
  async listActivity(
    workspaceId: string,
    userId: string,
    query: ListActivityQueryInput,
  ): Promise<PaginatedActivityDTO> {
    await getMembershipOrThrow(membershipRepository, workspaceId, userId);

    const cursor = query.cursor ? decodeTimestampIdCursor(query.cursor) : null;
    const page = await activityRepository.findPage(workspaceId, query.limit, cursor);

    return {
      items: page.items.map(toActivityEventDTO),
      nextCursor: page.nextCursor ? encodeTimestampIdCursor(page.nextCursor) : null,
      hasMore: page.hasMore,
    };
  }
}

export const activityService = new ActivityService();
