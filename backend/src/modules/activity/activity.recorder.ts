import type { ActivityEventType } from "../../generated/prisma/client.js";
import { logger } from "../../lib/logger.js";
import { workspaceChanges } from "../workspace-events/workspace-changes.js";

export interface RecordActivityInput {
  workspaceId: string;
  actorId: string | null;
  type: ActivityEventType;
  /** Only for items that still exist; deleted items go in `data` (no foreign key). */
  documentId?: string;
  folderId?: string;
  subjectUserId?: string;
  /** Snapshots and details. `documentName`/`folderName` are filled in when omitted. */
  data?: Record<string, unknown>;
}

export interface DocumentSnapshot {
  name: string;
  folderId: string | null;
}

export interface FolderSnapshot {
  name: string;
  parentFolderId: string | null;
}

/** Where activity is stored. Installed at startup (server.ts); see activityRecorder. */
export interface ActivitySink {
  record(input: RecordActivityInput): Promise<void>;
  documentSnapshot(workspaceId: string, documentId: string): Promise<DocumentSnapshot | null>;
  folderSnapshot(workspaceId: string, folderId: string): Promise<FolderSnapshot | null>;
}

let sink: ActivitySink | null = null;

/** Installs the sink. Returns a function that removes it again if still installed (tests). */
export function registerActivitySink(next: ActivitySink): () => void {
  sink = next;
  return () => {
    if (sink === next) {
      sink = null;
    }
  };
}

/**
 * What services call, after their change has committed (and, for snapshots, just before it,
 * to keep the old name). Until a sink is installed — and in unit tests, which never install
 * one — every call does nothing, so services keep their exact repository calls and never
 * depend on the activity tables. Never throws: a lost feed entry must not fail the request.
 */
export const activityRecorder = {
  async record(input: RecordActivityInput): Promise<void> {
    const current = sink;
    let stored = false;
    if (current) {
      try {
        await current.record(input);
        stored = true;
      } catch (err) {
        logger.warn(
          { err, type: input.type, workspaceId: input.workspaceId },
          "Failed to record workspace activity",
        );
      }
    }

    // Every recorded change is also a reason for members' open tabs to reload their lists —
    // sent even when no sink is installed or storing failed. Sent after storing, so tabs that
    // reload the feed on the signal see the new event.
    workspaceChanges.notifyActivity(input.workspaceId, input.type, stored);
  },

  async documentSnapshot(workspaceId: string, documentId: string): Promise<DocumentSnapshot | null> {
    const current = sink;
    if (!current) return null;
    try {
      return await current.documentSnapshot(workspaceId, documentId);
    } catch (err) {
      logger.warn({ err, documentId }, "Failed to read document snapshot for activity");
      return null;
    }
  },

  async folderSnapshot(workspaceId: string, folderId: string): Promise<FolderSnapshot | null> {
    const current = sink;
    if (!current) return null;
    try {
      return await current.folderSnapshot(workspaceId, folderId);
    } catch (err) {
      logger.warn({ err, folderId }, "Failed to read folder snapshot for activity");
      return null;
    }
  },
};
