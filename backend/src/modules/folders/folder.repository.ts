import { prisma } from "../../lib/prisma.js";
import { escapeLike } from "../../lib/like.js";
import { Prisma, type Folder } from "../../generated/prisma/client.js";
import { NotFoundError, BadRequestError, ConflictError } from "../../errors/app.error.js";

export interface CreateFolderData {
  workspaceId: string;
  name: string;
  parentFolderId?: string | null;
  createdById: string;
}

export interface UpdateFolderData {
  name?: string;
  parentFolderId?: string | null;
}

export class FolderRepository {
  /**
   * Creates a new folder within a workspace.
   */
  async create(data: CreateFolderData): Promise<Folder> {
    return prisma.folder.create({
      data: {
        workspaceId: data.workspaceId,
        name: data.name.trim(),
        parentFolderId: data.parentFolderId ?? null,
        createdById: data.createdById,
      },
    });
  }

  /**
   * Finds a folder by name under a given parent (or root if null) within a workspace,
   * comparing case-insensitively and trimming whitespace.
   */
  async findByNameAndParent(
    workspaceId: string,
    parentFolderId: string | null,
    name: string,
  ): Promise<Folder | null> {
    const trimmedName = name.trim();

    return prisma.folder.findFirst({
      where: {
        workspaceId,
        parentFolderId: parentFolderId ?? null,
        name: {
          equals: escapeLike(trimmedName),
          mode: "insensitive",
        },
      },
    });
  }

  /**
   * Finds a specific folder by ID within a specific workspace.
   *
   * Tenant Isolation:
   * Always includes workspaceId in the query so no folder can be
   * accessed across workspace boundaries.
   */
  async findById(
    workspaceId: string,
    folderId: string,
  ): Promise<Folder | null> {
    return prisma.folder.findFirst({
      where: {
        id: folderId,
        workspaceId,
      },
    });
  }

  /**
   * Lists folders in a workspace.
   * If parentFolderId is explicitly provided (string or null), filters by that parent.
   * If parentFolderId is undefined, returns all folders in the workspace.
   */
  async findByWorkspace(
    workspaceId: string,
    parentFolderId?: string | null,
  ): Promise<Folder[]> {
    const whereClause: { workspaceId: string; parentFolderId?: string | null } = {
      workspaceId,
    };

    if (parentFolderId !== undefined) {
      whereClause.parentFolderId = parentFolderId;
    }

    return prisma.folder.findMany({
      where: whereClause,
      orderBy: [
        { parentFolderId: "asc" },
        { createdAt: "asc" },
      ],
    });
  }

  /**
   * Updates a folder's name and/or parentFolderId.
   */
  async update(
    workspaceId: string,
    folderId: string,
    data: UpdateFolderData,
  ): Promise<Folder | null> {
    const updateData: UpdateFolderData = { ...data };
    if (updateData.name !== undefined) {
      updateData.name = updateData.name.trim();
    }

    // Perform update guarded by workspaceId
    const updateResult = await prisma.folder.updateMany({
      where: {
        id: folderId,
        workspaceId,
      },
      data: updateData,
    });

    if (updateResult.count === 0) {
      return null;
    }

    return this.findById(workspaceId, folderId);
  }

  /**
   * Returns the IDs of a folder and all of its descendants (sorted), via a downward
   * recursive CTE scoped to the workspace. Empty if the root folder does not exist.
   * UNION (not UNION ALL) guarantees termination even if the tree were ever corrupted
   * into a cycle; moveFolder prevents cycles, so normally both behave the same.
   */
  async findSubtreeFolderIds(
    workspaceId: string,
    rootFolderId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<string[]> {
    const rows = await client.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE subtree AS (
        SELECT id
        FROM "folders"
        WHERE id = ${rootFolderId} AND "workspaceId" = ${workspaceId}

        UNION

        SELECT f.id
        FROM "folders" f
        INNER JOIN subtree s ON f."parentFolderId" = s.id
        WHERE f."workspaceId" = ${workspaceId}
      )
      SELECT id FROM subtree ORDER BY id
    `;

    return rows.map((row) => row.id);
  }

  /**
   * Locks the given folder rows FOR UPDATE, in deterministic ID order (ORDER BY is applied
   * before the row locks are taken), and returns the IDs that were locked.
   *
   * FOR UPDATE conflicts with the FOR KEY SHARE lock PostgreSQL's FK check takes on a
   * referenced folder when a document or folder is inserted into it or moved into it
   * (documents.folderId / folders.parentFolderId), so while these locks are held nothing
   * can be added under these folders. Must be called inside a transaction.
   */
  async lockFoldersForUpdate(
    workspaceId: string,
    folderIds: string[],
    client: Prisma.TransactionClient,
  ): Promise<string[]> {
    if (folderIds.length === 0) {
      return [];
    }

    const rows = await client.$queryRaw<{ id: string }[]>`
      SELECT id FROM "folders"
      WHERE "workspaceId" = ${workspaceId} AND id IN (${Prisma.join(folderIds)})
      ORDER BY id
      FOR UPDATE
    `;

    return rows.map((row) => row.id);
  }

  /**
   * Deletes a folder by ID within a specific workspace.
   *
   * PostgreSQL Cascade:
   * Because of `parentFolder Folder? @relation(..., onDelete: Cascade)`,
   * deleting this folder automatically cascade-deletes all its subfolders.
   */
  async delete(
    workspaceId: string,
    folderId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<boolean> {
    const deleteResult = await client.folder.deleteMany({
      where: {
        id: folderId,
        workspaceId,
      },
    });

    return deleteResult.count > 0;
  }

  /**
   * Atomically moves a folder to a new parent (or root) within a database transaction.
   *
   * Concurrency & Tree Invariant Protection:
   * 0. Serializes every folder move in the workspace (DATA-02) by locking the workspace row
   *    FOR NO KEY UPDATE before touching any folder. The cycle check reads the destination's
   *    ancestors, which are NOT locked; without this, two moves with disjoint source/target
   *    rows (e.g. P→into Q1 and Q→into P1) could each validate against a hierarchy missing
   *    the other's uncommitted change and jointly persist a cycle. With moves serialized,
   *    each READ COMMITTED statement sees every previously committed move.
   *    NO KEY UPDATE does not conflict with the FOR KEY SHARE locks taken by FK checks on
   *    inserts that reference the workspace, so creating content is not blocked.
   * 1. Acquires row-level exclusive locks (FOR UPDATE) on source and target folders in
   *    deterministic ORDER BY id order (same ordering as deleteFolder's subtree lock).
   * 2. Verifies both folders belong to the workspace.
   * 3. Executes Recursive CTE cycle detection within the locked transaction context.
   * 4. Updates parentFolderId atomically.
   *
   * Lock order: workspace row → folder rows (sorted).
   */
  async moveFolder(
    workspaceId: string,
    folderId: string,
    newParentId: string | null,
  ): Promise<Folder> {
    return prisma.$transaction(
      async (tx) => {
        // 0. Workspace-level move lock: the FIRST lock taken, for every move (root or nested).
        //    The service has already verified membership, so a missing workspace here means it
        //    was deleted concurrently, together with its folders: report the folder as missing,
        //    exactly as the folder lock below would.
        const lockedWorkspace = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "workspaces"
          WHERE id = ${workspaceId}
          FOR NO KEY UPDATE;
        `;
        if (lockedWorkspace.length === 0) {
          throw new NotFoundError("Folder not found");
        }

        let locked: { id: string; name: string }[] = [];

        // 1. If moving to root, lock source folder; if moving to parent, lock both source and parent in deterministic order
        if (newParentId === null) {
          locked = await tx.$queryRaw<{ id: string; name: string }[]>`
            SELECT id, name FROM "folders"
            WHERE id = ${folderId} AND "workspaceId" = ${workspaceId}
            FOR UPDATE;
          `;

          if (locked.length === 0) {
            throw new NotFoundError("Folder not found");
          }
        } else {
          if (newParentId === folderId) {
            throw new BadRequestError("A folder cannot be moved into itself");
          }

          // Lock both rows in deterministic order. ORDER BY is applied before the row locks are
          // taken, so the database acquires them in id order (a JS sort of the IN list alone
          // does not control the order in which PostgreSQL locks rows).
          locked = await tx.$queryRaw<{ id: string; name: string }[]>`
            SELECT id, name FROM "folders"
            WHERE id IN (${folderId}, ${newParentId}) AND "workspaceId" = ${workspaceId}
            ORDER BY id
            FOR UPDATE;
          `;

          const lockedIds = new Set(locked.map((r) => r.id));
          if (!lockedIds.has(folderId)) {
            throw new NotFoundError("Folder not found");
          }
          if (!lockedIds.has(newParentId)) {
            throw new NotFoundError("Parent folder not found");
          }

          // Cycle check inside locked transaction context. UNION (not UNION ALL) removes
          // duplicate rows, so the walk terminates even if a pre-existing cycle is reached.
          const cycleCheck = await tx.$queryRaw<{ is_descendant: boolean }[]>`
            WITH RECURSIVE folder_ancestors AS (
              SELECT id, "parentFolderId", "workspaceId"
              FROM "folders"
              WHERE id = ${newParentId} AND "workspaceId" = ${workspaceId}

              UNION

              SELECT f.id, f."parentFolderId", f."workspaceId"
              FROM "folders" f
              INNER JOIN folder_ancestors fa ON f.id = fa."parentFolderId"
              WHERE f."workspaceId" = ${workspaceId}
            )
            SELECT EXISTS (
              SELECT 1 FROM folder_ancestors WHERE id = ${folderId}
            ) AS is_descendant;
          `;

          if (cycleCheck[0]?.is_descendant) {
            throw new BadRequestError(
              "Cannot move a folder into one of its descendants (circular dependency)",
            );
          }
        }

        // 2. Pre-flight check under lock: Verify target location does not contain duplicate folder name
        const sourceFolder = locked.find((r) => r.id === folderId);
        if (sourceFolder) {
          const duplicate = await tx.folder.findFirst({
            where: {
              workspaceId,
              parentFolderId: newParentId,
              id: { not: folderId },
              name: {
                equals: escapeLike(sourceFolder.name.trim()),
                mode: "insensitive",
              },
            },
          });

          if (duplicate) {
            throw new ConflictError(
              "A folder with this name already exists in this location",
            );
          }
        }

        // 3. Atomically update parentFolderId
        return tx.folder.update({
          where: { id: folderId },
          data: { parentFolderId: newParentId },
        });
      },
      {
        maxWait: 10000,
        timeout: 10000,
      },
    );
  }
}

export const folderRepository = new FolderRepository();
