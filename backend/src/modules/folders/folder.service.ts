import { folderRepository } from "./folder.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { getMembershipOrThrow } from "../memberships/membership.guard.js";
import { documentRepository } from "../documents/document.repository.js";
import { commentRepository } from "../comments/comment.repository.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import { prisma } from "../../lib/prisma.js";
import {  toFolderDTO,
  toFolderListDTO,
  type FolderDTO,
} from "./folder.dto.js";
import type {
  CreateFolderInput,
  UpdateFolderInput,
  MoveFolderInput,
} from "./folder.validator.js";
import {
  WorkspaceRole,
  Prisma,
  CommentTargetType,
  ActivityEventType,
} from "../../generated/prisma/client.js";
import {
  NotFoundError,
  ForbiddenError,
  BadRequestError,
  ConflictError,
} from "../../errors/app.error.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";
import { activityRecorder } from "../activity/activity.recorder.js";

/** True when both ID lists contain exactly the same IDs (order-insensitive). */
function sameIdSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

export class FolderService {
  /**
   * Helper to assert that the actor has mutation permissions in this workspace.
   * OWNER, ADMIN, and EDITOR are allowed to mutate folders.
   * VIEWER is read-only.
   */
  private assertCanModifyFolders(role: WorkspaceRole): void {
    if (role === WorkspaceRole.VIEWER) {
      throw new ForbiddenError(
        "You do not have permission to modify folders in this workspace",
      );
    }
  }

  /**
   * Creates a new folder.
   * Supports top-level (parentFolderId = null) and nested folders.
   * Enforces case-insensitive duplicate name uniqueness under the same parent.
   */
  async createFolder(
    workspaceId: string,
    actorUserId: string,
    input: CreateFolderInput,
  ): Promise<FolderDTO> {
    // 1. Verify workspace membership & write permission
    const membership = await getMembershipOrThrow(membershipRepository, workspaceId, actorUserId);
    this.assertCanModifyFolders(membership.role);

    const normalizedName = input.name.trim();
    const parentFolderId = input.parentFolderId ?? null;

    // 2. If parentFolderId is provided, verify it exists within the SAME workspace
    if (parentFolderId) {
      const parent = await folderRepository.findById(
        workspaceId,
        parentFolderId,
      );

      if (!parent) {
        throw new NotFoundError("Parent folder not found");
      }
    }

    // 3. Pre-flight check: Reject duplicate names under the same parent in this workspace
    const existing = await folderRepository.findByNameAndParent(
      workspaceId,
      parentFolderId,
      normalizedName,
    );
    if (existing) {
      throw new ConflictError(
        "A folder with this name already exists in this location",
      );
    }

    // 4. Persist the new folder with concurrency guard against race conditions
    let folder: Awaited<ReturnType<typeof folderRepository.create>>;
    try {
      folder = await folderRepository.create({
        workspaceId,
        name: normalizedName,
        parentFolderId,
        createdById: actorUserId,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictError(
          "A folder with this name already exists in this location",
        );
      }
      // The parent passed the pre-check but was deleted concurrently (e.g. by deleteFolder,
      // whose row locks make this insert wait and then fail its FK check). Map to 404 only
      // after confirming the parent is really gone; any other FK failure is rethrown.
      if (
        parentFolderId &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2003" &&
        !(await folderRepository.findById(workspaceId, parentFolderId))
      ) {
        throw new NotFoundError("Parent folder not found");
      }
      throw error;
    }

    await activityRecorder.record({
      workspaceId,
      actorId: actorUserId,
      type: ActivityEventType.FOLDER_CREATED,
      folderId: folder.id,
      data: { folderName: folder.name, parentFolderId: folder.parentFolderId ?? null },
    });

    return toFolderDTO(folder);
  }

  /**
   * Lists folders belonging to an authorized workspace.
   * Supports optional parentFolderId filtering.
   */
  async listFolders(
    workspaceId: string,
    actorUserId: string,
    parentFolderId?: string | null,
  ): Promise<FolderDTO[]> {
    // 1. Verify workspace membership (any role can read)
    await getMembershipOrThrow(membershipRepository, workspaceId, actorUserId);

    // 2. Fetch and return DTOs
    const folders = await folderRepository.findByWorkspace(
      workspaceId,
      parentFolderId,
    );

    return toFolderListDTO(folders);
  }

  /**
   * Retrieves a single folder by ID within the workspace.
   */
  async getFolder(
    workspaceId: string,
    actorUserId: string,
    folderId: string,
  ): Promise<FolderDTO> {
    // 1. Verify workspace membership
    await getMembershipOrThrow(membershipRepository, workspaceId, actorUserId);

    // 2. Fetch folder with composite workspaceId guard
    const folder = await folderRepository.findById(workspaceId, folderId);

    if (!folder) {
      throw new NotFoundError("Folder not found");
    }

    return toFolderDTO(folder);
  }

  /**
   * Renames a folder.
   * Enforces case-insensitive duplicate name uniqueness under the folder's parent.
   */
  async renameFolder(
    workspaceId: string,
    actorUserId: string,
    folderId: string,
    input: UpdateFolderInput,
  ): Promise<FolderDTO> {
    // 1. Verify workspace membership & write permission
    const membership = await getMembershipOrThrow(membershipRepository, workspaceId, actorUserId);
    this.assertCanModifyFolders(membership.role);

    // 2. Verify folder exists in this workspace
    const existing = await folderRepository.findById(workspaceId, folderId);
    if (!existing) {
      throw new NotFoundError("Folder not found");
    }

    const normalizedName = input.name.trim();

    // 3. Pre-flight check: Reject duplicate names under the same parent (excluding this folder)
    const duplicate = await folderRepository.findByNameAndParent(
      workspaceId,
      existing.parentFolderId,
      normalizedName,
    );
    if (duplicate && duplicate.id !== folderId) {
      throw new ConflictError(
        "A folder with this name already exists in this location",
      );
    }

    // 4. Perform update with concurrency guard against race conditions
    let updated: Awaited<ReturnType<typeof folderRepository.update>>;
    try {
      updated = await folderRepository.update(workspaceId, folderId, {
        name: normalizedName,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictError(
          "A folder with this name already exists in this location",
        );
      }
      throw error;
    }

    if (!updated) {
      throw new NotFoundError("Folder not found");
    }

    if (existing.name !== updated.name) {
      await activityRecorder.record({
        workspaceId,
        actorId: actorUserId,
        type: ActivityEventType.FOLDER_RENAMED,
        folderId: updated.id,
        data: { folderName: updated.name, oldName: existing.name, newName: updated.name },
      });
    }

    return toFolderDTO(updated);
  }

  /**
   * Moves a folder to a new parent folder or to the workspace root (parentFolderId = null).
   *
   * Invariants Enforced:
   * 1. Target parent must belong to the same workspace.
   * 2. Folder cannot be moved into itself.
   * 3. Folder cannot be moved into one of its descendants (Cycle Prevention).
   * 4. Moving to root is supported via parentFolderId = null.
   * 5. Folder ID, existing children, and metadata are preserved.
   */
  async moveFolder(
    workspaceId: string,
    actorUserId: string,
    folderId: string,
    input: MoveFolderInput,
  ): Promise<FolderDTO> {
    // 1. Verify workspace membership & write permission
    const membership = await getMembershipOrThrow(membershipRepository, workspaceId, actorUserId);
    this.assertCanModifyFolders(membership.role);

    // Origin parent for the activity feed (null when no activity sink is installed)
    const before = await activityRecorder.folderSnapshot(workspaceId, folderId);

    // 2. Perform atomic reparenting with transactional cycle protection & duplicate detection
    let moved: Awaited<ReturnType<typeof folderRepository.moveFolder>>;
    try {
      moved = await folderRepository.moveFolder(
        workspaceId,
        folderId,
        input.parentFolderId,
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictError(
          "A folder with this name already exists in this location",
        );
      }
      throw error;
    }

    if (!before || before.parentFolderId !== moved.parentFolderId) {
      await activityRecorder.record({
        workspaceId,
        actorId: actorUserId,
        type: ActivityEventType.FOLDER_MOVED,
        folderId: moved.id,
        data: {
          folderName: moved.name,
          fromParentFolderId: before?.parentFolderId ?? null,
          toParentFolderId: moved.parentFolderId ?? null,
        },
      });
    }

    return toFolderDTO(moved);
  }

  /**
   * Deletes a folder and its entire subtree (subfolders, documents and all document data
   * via PostgreSQL cascades, plus the documents' comments explicitly).
   *
   * All-or-nothing authorization (DATA-04): besides the workspace folder role check, the
   * actor must have effective `canDelete` on EVERY document in the subtree, computed by the
   * shared DocumentAccessService calculation. Otherwise 403 and nothing is deleted.
   *
   * Lock order (one transaction): actor membership row → all subtree folder rows (sorted by
   * ID, root included) → all subtree document rows (sorted by ID, DATA-08) → rows removed by
   * the deletes. Holding the folder locks blocks every insert/move of a document or folder
   * INTO the subtree (their FK checks need FOR KEY SHARE on the folder); holding the document
   * locks blocks moves OUT of it and comment creation on its documents, so the documents that
   * are authorized are exactly the ones deleted, and no comment on them can survive.
   */
  async deleteFolder(
    workspaceId: string,
    actorUserId: string,
    folderId: string,
  ): Promise<{ message: string }> {
    // Fast path outside the transaction: non-members (404) and VIEWERs (403) never open one.
    const membership = await getMembershipOrThrow(membershipRepository, workspaceId, actorUserId);
    this.assertCanModifyFolders(membership.role);

    // Name for the activity feed, read before the row is gone
    const before = await activityRecorder.folderSnapshot(workspaceId, folderId);

    const deletedDocumentIds = await prisma.$transaction(
      async (tx) => {
        // 1. Lock the actor's membership row, then re-read the role under the lock.
        //    Serializes with removeMember / leaveWorkspace / changeMemberRole and with
        //    setDocumentAccess targeting the actor (all lock or write this row first), so the
        //    actor's role and overrides cannot change while their capabilities are evaluated.
        const lockedMembership = await membershipRepository.lockMembershipForUpdate(
          workspaceId,
          actorUserId,
          tx,
        );
        if (!lockedMembership) {
          throw new NotFoundError("Workspace not found");
        }
        const currentMembership = await getMembershipOrThrow(
          membershipRepository,
          workspaceId,
          actorUserId,
          tx,
        );
        this.assertCanModifyFolders(currentMembership.role);

        // 2. Discover the subtree (root + all descendants).
        const discovered = await folderRepository.findSubtreeFolderIds(workspaceId, folderId, tx);
        if (discovered.length === 0) {
          throw new NotFoundError("Folder not found");
        }

        // 3. Lock every subtree folder row, root included, in one statement in sorted ID order.
        //    (Locking the root separately first would break the sorted order moveFolder uses
        //    and could deadlock with a concurrent move inside the subtree.)
        const locked = await folderRepository.lockFoldersForUpdate(workspaceId, discovered, tx);
        if (!locked.includes(folderId)) {
          throw new NotFoundError("Folder not found");
        }

        // 4. Re-discover under the locks. A folder committed into (or out of) the subtree
        //    between steps 2 and 3 would be missed by the locks: refuse rather than guess.
        const subtree = await folderRepository.findSubtreeFolderIds(workspaceId, folderId, tx);
        if (!sameIdSet(discovered, subtree)) {
          throw new ConflictError(
            "The folder's contents changed while it was being deleted. Please try again.",
          );
        }

        // 5. Lock every document in the subtree FOR UPDATE, sorted by ID (DATA-08). None can be
        //    added while the folder locks are held; with the document locks held, no comment
        //    can be created on them (createComment takes FOR KEY SHARE) and none can be moved
        //    out (moveDocument's UPDATE waits). Kept as its own statement so the comment cleanup
        //    in step 7 runs with a fresh snapshot taken after these locks were granted, and so
        //    sees any comment that committed while this statement waited.
        const documentIds = await documentRepository.lockIdsByFolderIdsForUpdate(
          workspaceId,
          subtree,
          tx,
        );

        // 6. All-or-nothing: the actor needs effective canDelete on every one of them.
        const denied = await documentAccessService.findDocumentIdsWithoutDelete(
          actorUserId,
          currentMembership.role,
          documentIds,
          tx,
        );
        if (denied.length > 0) {
          throw new ForbiddenError(
            "You do not have permission to delete one or more documents in this folder",
          );
        }

        // 7. Comments have no FK to documents, so the cascade cannot remove them.
        if (documentIds.length > 0) {
          await commentRepository.deleteByTargets(CommentTargetType.DOCUMENT, documentIds, tx);
        }

        // 8. Delete the root; PostgreSQL cascades subfolders, documents, contents, versions
        //    and overrides, and sets notification/chat document references to NULL.
        const deleted = await folderRepository.delete(workspaceId, folderId, tx);
        if (!deleted) {
          throw new NotFoundError("Folder not found");
        }

        return documentIds;
      },
      {
        maxWait: 10000,
        timeout: 10000,
      },
    );

    // Post-commit: close the live editing sessions of the deleted documents, if any
    if (Array.isArray(deletedDocumentIds) && deletedDocumentIds.length > 0) {
      collaborationHooks.documentsDeleted(deletedDocumentIds);
    }

    // The folder row is gone, so its id goes in `data` rather than the foreign-key column
    await activityRecorder.record({
      workspaceId,
      actorId: actorUserId,
      type: ActivityEventType.FOLDER_DELETED,
      data: {
        folderId,
        folderName: before?.name ?? null,
        documentCount: Array.isArray(deletedDocumentIds) ? deletedDocumentIds.length : 0,
      },
    });

    return { message: "Folder deleted successfully" };
  }
}

export const folderService = new FolderService();
