import { prisma } from "../../lib/prisma.js";
import type { Prisma } from "../../generated/prisma/client.js";
import type { TimestampIdCursor } from "../../lib/pagination-cursor.js";
import type { RecordActivityInput } from "./activity.recorder.js";

const USER_SUMMARY = { select: { id: true, name: true } } as const;

const ACTIVITY_SELECT = {
  id: true,
  type: true,
  createdAt: true,
  documentId: true,
  folderId: true,
  data: true,
  actor: USER_SUMMARY,
  subjectUser: USER_SUMMARY,
} as const;

export type ActivityRecord = Prisma.ActivityEventGetPayload<{ select: typeof ACTIVITY_SELECT }>;

export interface ActivityPage {
  items: ActivityRecord[];
  hasMore: boolean;
  nextCursor: TimestampIdCursor | null;
}

export class ActivityRepository {
  async create(input: RecordActivityInput & { data: Record<string, unknown> }): Promise<void> {
    await prisma.activityEvent.create({
      data: {
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        type: input.type,
        documentId: input.documentId ?? null,
        folderId: input.folderId ?? null,
        subjectUserId: input.subjectUserId ?? null,
        data: input.data as Prisma.InputJsonObject,
      },
    });
  }

  /**
   * One page of a workspace's events, newest first. Keyset order (createdAt DESC, id DESC)
   * with limit + 1 rows to detect hasMore — the same convention as comments and notifications.
   */
  async findPage(
    workspaceId: string,
    limit: number,
    cursor: TimestampIdCursor | null,
  ): Promise<ActivityPage> {
    const records = await prisma.activityEvent.findMany({
      where: {
        workspaceId,
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      select: ACTIVITY_SELECT,
    });

    const hasMore = records.length > limit;
    const items = hasMore ? records.slice(0, limit) : records;
    const last = items.length > 0 ? items[items.length - 1] : null;

    return {
      items,
      hasMore,
      nextCursor: hasMore && last ? { createdAt: last.createdAt, id: last.id } : null,
    };
  }

  async findDocumentSnapshot(workspaceId: string, documentId: string) {
    return prisma.document.findFirst({
      where: { id: documentId, workspaceId },
      select: { name: true, folderId: true },
    });
  }

  async findFolderSnapshot(workspaceId: string, folderId: string) {
    return prisma.folder.findFirst({
      where: { id: folderId, workspaceId },
      select: { name: true, parentFolderId: true },
    });
  }

  /** Deletes events created before `cutoff`; returns how many. */
  async deleteOlderThan(cutoff: Date): Promise<number> {
    const result = await prisma.activityEvent.deleteMany({ where: { createdAt: { lt: cutoff } } });
    return result.count;
  }
}

export const activityRepository = new ActivityRepository();
