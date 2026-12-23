import { prisma } from "../../lib/prisma.js";
import type { DocumentType } from "../../generated/prisma/client.js";

export const RECENT_DOCUMENT_SELECT = {
  lastOpenedAt: true,
  document: {
    select: {
      id: true,
      name: true,
      type: true,
      workspaceId: true,
      folderId: true,
      createdAt: true,
      updatedAt: true,
      workspace: { select: { id: true, name: true } },
    },
  },
} as const;

export type RecentDocumentRecord = {
  lastOpenedAt: Date;
  document: {
    id: string;
    name: string;
    type: DocumentType;
    workspaceId: string;
    folderId: string | null;
    createdAt: Date;
    updatedAt: Date;
    workspace: { id: string; name: string };
  };
};

export class RecentDocumentRepository {
  /**
   * Records that `userId` opened `documentId` now. One statement, no prior read; an existing
   * row is rewritten only if it is more than a minute old, so reloads and reconnects do not
   * write every time. Timestamps are UTC, like every Prisma-written timestamp column.
   */
  async recordOpen(userId: string, documentId: string): Promise<void> {
    await prisma.$executeRaw`
      INSERT INTO "document_visits" ("userId", "documentId", "lastOpenedAt")
      VALUES (${userId}, ${documentId}, CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
      ON CONFLICT ("userId", "documentId") DO UPDATE
        SET "lastOpenedAt" = EXCLUDED."lastOpenedAt"
        WHERE "document_visits"."lastOpenedAt" < EXCLUDED."lastOpenedAt" - INTERVAL '1 minute'
    `;
  }

  /**
   * The user's most recently opened documents, newest first, limited to workspaces the user
   * currently belongs to (the same visibility rule as every document read).
   */
  async findRecent(userId: string, limit: number): Promise<RecentDocumentRecord[]> {
    return prisma.documentVisit.findMany({
      where: {
        userId,
        document: { workspace: { memberships: { some: { userId } } } },
      },
      orderBy: [{ lastOpenedAt: "desc" }, { documentId: "asc" }],
      take: limit,
      select: RECENT_DOCUMENT_SELECT,
    });
  }
}

export const recentDocumentRepository = new RecentDocumentRepository();
