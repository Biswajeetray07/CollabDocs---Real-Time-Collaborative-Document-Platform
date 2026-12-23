import { prisma } from "../../lib/prisma.js";
import { escapeLike } from "../../lib/like.js";
import {
  Prisma,
  WorkspaceRole,
  type Document,
  type DocumentType,
} from "../../generated/prisma/client.js";
import { initialContent } from "./document-templates.js";

export const SHARED_WITH_ME_INCLUDE = {
  document: {
    include: {
      createdBy: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
  },
  sharedBy: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
} as const;

export type SharedWithMeRecord = Prisma.DocumentAccessGetPayload<{
  include: typeof SHARED_WITH_ME_INCLUDE;
}>;

export interface FindSharedWithMeOptions {
  search?: string;
  sortBy?: "sharedAt" | "updatedAt";
  sortOrder?: "asc" | "desc";
  skip?: number;
  take?: number;
}

export interface CreateDocumentData {
  workspaceId: string;
  name: string;
  folderId?: string | null;
  /** Omitted: a blank document (the column's default). */
  type?: DocumentType;
  createdById: string;
}

export interface UpdateDocumentData {
  name: string;
}

export class DocumentRepository {
  /**
   * Creates a new document within a workspace.
   */
  async create(
    data: CreateDocumentData,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<Document> {
    return client.document.create({
      data: {
        workspaceId: data.workspaceId,
        name: data.name,
        folderId: data.folderId ?? null,
        type: data.type,
        createdById: data.createdById,
        // API-09: every document gets its content row (empty `{}` or its type's starting
        // sections, revision 1) in the same create, so content reads, edits, versions and
        // restores never depend on a prior GET having initialized it. Runs on the caller's
        // client (createDocument's transaction).
        content: {
          create: {
            content: initialContent(data.type),
            revision: 1,
          },
        },
      },
    });
  }

  /**
   * Finds a specific document by ID within a specific workspace.
   *
   * Tenant Isolation:
   * Compounding workspaceId in the query guarantees that documents can never
   * be fetched across workspace boundaries.
   */
  async findById(
    workspaceId: string,
    documentId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<Document | null> {
    return client.document.findFirst({
      where: {
        id: documentId,
        workspaceId,
      },
    });
  }

  /**
   * Finds a document with this name in one location (a folder, or the workspace root when
   * `folderId` is null), comparing case-insensitively and ignoring surrounding spaces: the same
   * rule as the documents_workspace_*_lower_name_idx unique indexes.
   */
  async findByNameInLocation(
    workspaceId: string,
    folderId: string | null,
    name: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<Document | null> {
    return client.document.findFirst({
      where: {
        workspaceId,
        folderId,
        name: {
          equals: escapeLike(name.trim()),
          mode: "insensitive",
        },
      },
    });
  }

  /**
   * Finds a document by ID only if `userId` is currently a member of its workspace.
   *
   * Used by document-centric routes (no workspace in the URL, e.g.
   * /api/documents/:documentId/content) to locate the document's workspace before
   * evaluating permissions. Anti-enumeration (SEC-08): a nonexistent document and a
   * document in a workspace the caller does not belong to both return null, from one
   * query, so callers can respond identically in both cases.
   */
  async findByIdForMember(
    documentId: string,
    userId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<Document | null> {
    return client.document.findFirst({
      where: {
        id: documentId,
        workspace: { memberships: { some: { userId } } },
      },
    });
  }

  /**
   * DATA-08: locks a document row FOR KEY SHARE for comment creation, and returns it only if
   * `userId` is a member of the document's workspace (the same visibility rule as
   * findByIdForMember, so SEC-08 holds: a non-member gets null exactly as for a missing
   * document, and never takes a lock).
   *
   * FOR KEY SHARE conflicts only with deleting the row (or changing its key), so it blocks
   * document, folder and workspace deletion of this document until the caller commits, but
   * never blocks renames, moves or content edits. If a deletion already holds the row, this
   * waits; once the deletion commits the row is gone and null is returned.
   * Must be called inside a transaction.
   */
  async lockByIdForMemberForKeyShare(
    documentId: string,
    userId: string,
    client: Prisma.TransactionClient,
  ): Promise<{ id: string; workspaceId: string } | null> {
    const rows = await client.$queryRaw<{ id: string; workspaceId: string }[]>`
      SELECT d.id, d."workspaceId"
      FROM "documents" d
      WHERE d.id = ${documentId}
        AND EXISTS (
          SELECT 1
          FROM "workspace_memberships" m
          WHERE m."workspaceId" = d."workspaceId" AND m."userId" = ${userId}
        )
      FOR KEY SHARE OF d
    `;
    return rows[0] ?? null;
  }

  /**
   * Lists documents in a workspace.
   * If folderId is explicitly provided (UUID string or null), filters by that folder / root.
   * If folderId is undefined, returns all documents in the workspace.
   */
  async findByWorkspace(
    workspaceId: string,
    folderId?: string | null,
  ): Promise<Document[]> {
    const whereClause: { workspaceId: string; folderId?: string | null } = {
      workspaceId,
    };

    if (folderId !== undefined) {
      whereClause.folderId = folderId;
    }

    return prisma.document.findMany({
      where: whereClause,
      orderBy: [
        { folderId: "asc" },
        { createdAt: "asc" },
      ],
    });
  }

  /**
   * Locks and returns the IDs (sorted) of all documents directly inside any of the given
   * folders, scoped to the workspace. Used by folder deletion to enumerate and pin a subtree's
   * documents. Must be called inside a transaction.
   */
  async lockIdsByFolderIdsForUpdate(
    workspaceId: string,
    folderIds: string[],
    client: Prisma.TransactionClient,
  ): Promise<string[]> {
    if (folderIds.length === 0) {
      return [];
    }

    // DATA-08: FOR UPDATE, in ID order (ORDER BY is applied before the row locks are taken).
    // Conflicts with comment creation's FOR KEY SHARE and with moveDocument's UPDATE, so while
    // these locks are held no comment can be added to these documents and none can be moved
    // out of the folders. A row moved out (and committed) before the lock is granted is
    // re-checked against the WHERE clause and excluded.
    const rows = await client.$queryRaw<{ id: string }[]>`
      SELECT id FROM "documents"
      WHERE "workspaceId" = ${workspaceId} AND "folderId" IN (${Prisma.join(folderIds)})
      ORDER BY id
      FOR UPDATE
    `;
    return rows.map((row) => row.id);
  }

  /**
   * API-08: locks a document row FOR NO KEY UPDATE before its content is written, and reports
   * whether the document exists. Content edits and version restores take it FIRST, so they
   * lock document → content, the same order as document deletion (which deletes the document
   * row and then cascades to its content row). Locking content first would invert that order
   * and could deadlock with a concurrent deletion.
   *
   * FOR NO KEY UPDATE is the mode the following `document.updatedAt` UPDATE takes anyway. It
   * conflicts with deletion, renames, moves and other content writes to the same document (so
   * those serialize briefly), but not with comment creation's FOR KEY SHARE or with first-read
   * content creation's foreign-key check. Must be called inside a transaction.
   */
  async lockForContentWrite(
    documentId: string,
    client: Prisma.TransactionClient,
  ): Promise<boolean> {
    const rows = await client.$queryRaw<{ id: string }[]>`
      SELECT id FROM "documents"
      WHERE id = ${documentId}
      FOR NO KEY UPDATE
    `;
    return rows.length > 0;
  }

  /**
   * Updates a document's attributes (e.g. name).
   * Guarded by workspaceId to ensure tenant isolation.
   */
  async update(
    workspaceId: string,
    documentId: string,
    data: UpdateDocumentData,
  ): Promise<Document | null> {
    const updateResult = await prisma.document.updateMany({
      where: {
        id: documentId,
        workspaceId,
      },
      data,
    });

    if (updateResult.count === 0) {
      return null;
    }

    return this.findById(workspaceId, documentId);
  }

  /**
   * Moves a document to a target folder or to workspace root (targetFolderId: null).
   * Guarded by workspaceId to prevent cross-workspace movement.
   */
  async moveDocument(
    workspaceId: string,
    documentId: string,
    targetFolderId: string | null,
  ): Promise<Document | null> {
    const updateResult = await prisma.document.updateMany({
      where: {
        id: documentId,
        workspaceId,
      },
      data: {
        folderId: targetFolderId,
      },
    });

    if (updateResult.count === 0) {
      return null;
    }

    return this.findById(workspaceId, documentId);
  }

  /**
   * Deletes a document by ID within a specific workspace.
   * Only deletes this document; any containing folder remains untouched.
   */
  async delete(
    workspaceId: string,
    documentId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<boolean> {
    const deleteResult = await client.document.deleteMany({
      where: {
        id: documentId,
        workspaceId,
      },
    });

    return deleteResult.count > 0;
  }

  /**
   * Retrieves documents directly shared with the specified user via DocumentAccess.
   * Only records with active direct document permissions are returned (see
   * buildSharedWithMeWhere: EDITOR/VIEWER members only; dormant OWNER/ADMIN and
   * non-member overrides are excluded).
   * Excludes documents accessible exclusively through workspace membership.
   */
  async findSharedWithMe(
    userId: string,
    options: FindSharedWithMeOptions = {},
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<SharedWithMeRecord[]> {
    const where = this.buildSharedWithMeWhere(userId, options.search);

    const sortOrder: Prisma.SortOrder = options.sortOrder ?? "desc";
    const sortBy = options.sortBy ?? "sharedAt";

    const orderBy: Prisma.DocumentAccessOrderByWithRelationInput[] =
      sortBy === "updatedAt"
        ? [{ document: { updatedAt: sortOrder } }, { id: sortOrder }]
        : [{ createdAt: sortOrder }, { id: sortOrder }];

    return client.documentAccess.findMany({
      where,
      include: SHARED_WITH_ME_INCLUDE,
      orderBy,
      ...(typeof options.skip === "number" ? { skip: options.skip } : {}),
      ...(typeof options.take === "number" ? { take: options.take } : {}),
    });
  }

  /**
   * Counts the total number of documents directly shared with the specified user,
   * applying the same case-insensitive title search filter if provided.
   */
  async countSharedWithMe(
    userId: string,
    search?: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<number> {
    const where = this.buildSharedWithMeWhere(userId, search);

    return client.documentAccess.count({
      where,
    });
  }

  /**
   * Builds the scoped Prisma where filter for direct document shares for a recipient user.
   *
   * Only ACTIVE overrides are listed (API-10): the recipient must currently be an EDITOR or
   * VIEWER member of the document's workspace. For those roles the effective access computed
   * by DocumentAccessService is exactly the stored override role, so the listed `role` is the
   * effective permission. Excluded:
   * - OWNER/ADMIN members: their overrides are dormant (they resolve to ADMINISTRATOR); the
   *   entry reappears automatically if they are demoted and the override reactivates.
   * - Non-members: stale overrides must never expose another workspace's documents.
   * Applied in the database, so list and count (pagination) stay consistent.
   */
  private buildSharedWithMeWhere(
    userId: string,
    search?: string,
  ): Prisma.DocumentAccessWhereInput {
    const trimmedSearch = search?.trim();

    return {
      userId,
      document: {
        ...(trimmedSearch
          ? {
              name: {
                contains: escapeLike(trimmedSearch),
                mode: "insensitive",
              },
            }
          : {}),
        workspace: {
          memberships: {
            some: {
              userId,
              role: { in: [WorkspaceRole.EDITOR, WorkspaceRole.VIEWER] },
            },
          },
        },
      },
    };
  }
}

export const documentRepository = new DocumentRepository();
