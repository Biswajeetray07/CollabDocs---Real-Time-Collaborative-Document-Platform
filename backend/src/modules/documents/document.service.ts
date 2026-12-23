import { documentRepository } from "./document.repository.js";
import { folderRepository } from "../folders/folder.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { getMembershipOrThrow } from "../memberships/membership.guard.js";
import { commentRepository } from "../comments/comment.repository.js";
import { workspaceRepository } from "../workspace/workspace.repository.js";
import {
  toDocumentDTO,
  toDocumentListDTO,
  toPaginatedSharedWithMeDTO,
  type DocumentDTO,
  type PaginatedSharedWithMeDTO,
} from "./document.dto.js";
import type {
  CreateDocumentInput,
  UpdateDocumentInput,
  MoveDocumentInput,
  ListSharedWithMeQueryInput,
} from "./document.validator.js";
import {
  WorkspaceRole,
  CommentTargetType,
  Prisma,
  ActivityEventType,
} from "../../generated/prisma/client.js";
import { NotFoundError, ForbiddenError, ConflictError } from "../../errors/app.error.js";
import { prisma } from "../../lib/prisma.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";
import { activityRecorder } from "../activity/activity.recorder.js";

export const DOCUMENT_NAME_TAKEN_MESSAGE =
  "A document with this name already exists in this location";

/**
 * A unique violation on the documents table. Its only unique keys besides the primary key are
 * the documents_workspace_*_lower_name_idx indexes (one name per location), so any P2002 from a
 * document create, rename or move means the name was taken concurrently, after the pre-check.
 */
function isDuplicateNameError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export class DocumentService {
  /**
   * Rejects a name already used by another document in the same location (a folder, or the
   * root when `folderId` is null), ignoring case and surrounding spaces. `exceptDocumentId` is
   * the document being renamed or moved, so it never conflicts with itself.
   */
  private async assertNameAvailable(
    workspaceId: string,
    folderId: string | null,
    name: string,
    exceptDocumentId?: string,
  ): Promise<void> {
    const existing = await documentRepository.findByNameInLocation(workspaceId, folderId, name);
    if (existing && existing.id !== exceptDocumentId) {
      throw new ConflictError(DOCUMENT_NAME_TAKEN_MESSAGE);
    }
  }

  /**
   * Helper to assert that the actor has mutation permissions in this workspace.
   * OWNER, ADMIN, and EDITOR are allowed to mutate documents.
   * VIEWER is read-only.
   */
  private assertCanModifyDocuments(role: WorkspaceRole): void {
    if (role === WorkspaceRole.VIEWER) {
      throw new ForbiddenError(
        "You do not have permission to modify documents in this workspace",
      );
    }
  }

  /**
   * Maps a foreign-key violation to 404 "Folder not found" ONLY when the destination
   * folder is confirmed to be gone. This is the race where the folder passed the pre-check
   * but was deleted concurrently (deleteFolder's row locks make the write wait, then fail
   * its FK check). Any other error — including FK failures on other columns — is rethrown.
   */
  private async rethrowMissingFolderAsNotFound(
    error: unknown,
    workspaceId: string,
    folderId: string | null | undefined,
  ): Promise<never> {
    if (
      folderId &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2003" &&
      !(await folderRepository.findById(workspaceId, folderId))
    ) {
      throw new NotFoundError("Folder not found");
    }
    throw error;
  }

  /**
   * Creates a new document within a workspace.
   * Supports root-level (folderId = null) and folder-nested documents.
   */
  async createDocument(
    workspaceId: string,
    actorUserId: string,
    input: CreateDocumentInput,
  ): Promise<DocumentDTO> {
    // 1. Verify workspace membership & write permission
    const membership = await getMembershipOrThrow(membershipRepository, workspaceId, actorUserId);
    this.assertCanModifyDocuments(membership.role);

    // 2. If folderId is provided, verify folder exists within the SAME workspace
    if (input.folderId) {
      const folder = await folderRepository.findById(workspaceId, input.folderId);
      if (!folder) {
        throw new NotFoundError("Folder not found");
      }
    }

    // 3. Reject a name already used in that location (the unique index backs this up below)
    await this.assertNameAvailable(workspaceId, input.folderId ?? null, input.name);

    // 4. Persist the new document (DATA-08). The workspace row is locked FOR SHARE first, so
    //    the insert cannot land after a concurrent workspace deletion has taken its workspace
    //    lock (and so after its comment cleanup): either this commits first and the deletion
    //    then locks and removes the new document, or this waits and finds the workspace gone.
    let document: Awaited<ReturnType<typeof documentRepository.create>>;
    try {
      document = await prisma.$transaction(
        async (tx) => {
          const workspaceExists = await workspaceRepository.lockWorkspaceForShare(workspaceId, tx);
          if (!workspaceExists) {
            throw new NotFoundError("Workspace not found");
          }

          return documentRepository.create(
            {
              workspaceId,
              name: input.name,
              folderId: input.folderId ?? null,
              type: input.type,
              createdById: actorUserId,
            },
            tx,
          );
        },
        {
          maxWait: 10000,
          timeout: 10000,
        },
      );
    } catch (error) {
      if (isDuplicateNameError(error)) {
        throw new ConflictError(DOCUMENT_NAME_TAKEN_MESSAGE);
      }
      return this.rethrowMissingFolderAsNotFound(error, workspaceId, input.folderId);
    }

    await activityRecorder.record({
      workspaceId,
      actorId: actorUserId,
      type: ActivityEventType.DOCUMENT_CREATED,
      documentId: document.id,
      folderId: document.folderId ?? undefined,
      data: { documentName: document.name },
    });

    return toDocumentDTO(document);
  }

  /**
   * Lists documents belonging to an authorized workspace.
   * Supports optional folderId filtering (UUID string or null for root).
   */
  async listDocuments(
    workspaceId: string,
    actorUserId: string,
    folderId?: string | null,
  ): Promise<DocumentDTO[]> {
    // 1. Verify workspace membership (any role can read)
    await getMembershipOrThrow(membershipRepository, workspaceId, actorUserId);

    // 2. If folderId is specified as a folder UUID, verify it exists within this workspace
    if (folderId) {
      const folder = await folderRepository.findById(workspaceId, folderId);
      if (!folder) {
        throw new NotFoundError("Folder not found");
      }
    }

    // 3. Fetch and return DTOs
    const documents = await documentRepository.findByWorkspace(
      workspaceId,
      folderId,
    );

    return toDocumentListDTO(documents);
  }

  /**
   * Retrieves a single document by ID within the workspace.
   */
  async getDocument(
    workspaceId: string,
    actorUserId: string,
    documentId: string,
  ): Promise<DocumentDTO> {
    // 1. Verify workspace membership
    await getMembershipOrThrow(membershipRepository, workspaceId, actorUserId);

    // 2. Fetch document with composite workspaceId guard
    const document = await documentRepository.findById(workspaceId, documentId);
    if (!document) {
      throw new NotFoundError("Document not found");
    }

    return toDocumentDTO(document);
  }

  /**
   * Renames a document.
   * Authorization: effective document access (canRename), so document-level
   * overrides apply. Non-member / missing document -> 404 from the resolver.
   */
  async renameDocument(
    workspaceId: string,
    actorUserId: string,
    documentId: string,
    input: UpdateDocumentInput,
  ): Promise<DocumentDTO> {
    const access = await documentAccessService.resolveDocumentAccess(
      workspaceId,
      documentId,
      actorUserId,
    );
    if (!access.canRename) {
      throw new ForbiddenError("You do not have permission to rename this document");
    }

    // Reject a name another document in the same location already uses. Renaming a document
    // to its own name in different case ("notes" -> "Notes") is allowed.
    const current = await documentRepository.findById(workspaceId, documentId);
    if (!current) {
      throw new NotFoundError("Document not found");
    }
    await this.assertNameAvailable(workspaceId, current.folderId, input.name, documentId);

    // Old name for the activity feed (null when no activity sink is installed)
    const before = await activityRecorder.documentSnapshot(workspaceId, documentId);

    let updated: Awaited<ReturnType<typeof documentRepository.update>>;
    try {
      updated = await documentRepository.update(workspaceId, documentId, {
        name: input.name,
      });
    } catch (error) {
      if (isDuplicateNameError(error)) {
        throw new ConflictError(DOCUMENT_NAME_TAKEN_MESSAGE);
      }
      throw error;
    }

    if (!updated) {
      throw new NotFoundError("Document not found");
    }

    if (!before || before.name !== updated.name) {
      await activityRecorder.record({
        workspaceId,
        actorId: actorUserId,
        type: ActivityEventType.DOCUMENT_RENAMED,
        documentId: updated.id,
        data: { documentName: updated.name, oldName: before?.name ?? null, newName: updated.name },
      });
    }

    return toDocumentDTO(updated);
  }

  /**
   * Moves a document to a new destination folder or to workspace root (folderId = null).
   */
  async moveDocument(
    workspaceId: string,
    actorUserId: string,
    documentId: string,
    input: MoveDocumentInput,
  ): Promise<DocumentDTO> {
    // Authorization: effective document access (canMove = canEdit + workspace write role)
    const access = await documentAccessService.resolveDocumentAccess(
      workspaceId,
      documentId,
      actorUserId,
    );
    if (!access.canMove) {
      throw new ForbiddenError("You do not have permission to move this document");
    }

    // Validate destination folder if moving into a folder
    let targetFolderName: string | null = null;
    if (input.folderId !== null) {
      const targetFolder = await folderRepository.findById(
        workspaceId,
        input.folderId,
      );

      if (!targetFolder) {
        throw new NotFoundError("Folder not found");
      }
      targetFolderName = targetFolder.name;
    }

    // Reject the move when the destination already holds a document with this name
    const current = await documentRepository.findById(workspaceId, documentId);
    if (!current) {
      throw new NotFoundError("Document not found");
    }
    await this.assertNameAvailable(workspaceId, input.folderId, current.name, documentId);

    // Origin folder for the activity feed (null when no activity sink is installed)
    const before = await activityRecorder.documentSnapshot(workspaceId, documentId);

    let moved: Awaited<ReturnType<typeof documentRepository.moveDocument>>;
    try {
      moved = await documentRepository.moveDocument(
        workspaceId,
        documentId,
        input.folderId,
      );
    } catch (error) {
      if (isDuplicateNameError(error)) {
        throw new ConflictError(DOCUMENT_NAME_TAKEN_MESSAGE);
      }
      return this.rethrowMissingFolderAsNotFound(error, workspaceId, input.folderId);
    }

    if (!moved) {
      throw new NotFoundError("Document not found");
    }

    if (!before || before.folderId !== moved.folderId) {
      await activityRecorder.record({
        workspaceId,
        actorId: actorUserId,
        type: ActivityEventType.DOCUMENT_MOVED,
        documentId: moved.id,
        data: {
          documentName: moved.name,
          fromFolderId: before?.folderId ?? null,
          toFolderId: moved.folderId ?? null,
          toFolderName: targetFolderName,
        },
      });
    }

    return toDocumentDTO(moved);
  }

  /**
   * Deletes a document by ID within the workspace.
   */
  async deleteDocument(
    workspaceId: string,
    actorUserId: string,
    documentId: string,
  ): Promise<{ message: string }> {
    // Authorization: effective document access (canDelete = canEdit + workspace write role)
    const access = await documentAccessService.resolveDocumentAccess(
      workspaceId,
      documentId,
      actorUserId,
    );
    if (!access.canDelete) {
      throw new ForbiddenError("You do not have permission to delete this document");
    }

    // Name for the activity feed, read before the row is gone
    const before = await activityRecorder.documentSnapshot(workspaceId, documentId);

    // DATA-08: the DELETE locks the document row first, so it waits for any comment-creating
    // transaction holding FOR KEY SHARE on it; the comment cleanup is a separate, later
    // statement and therefore sees a comment that committed during that wait. The 10s budget
    // (project convention for transactions that can wait on row locks) covers that wait on the
    // high-latency database; the deletion logic itself is unchanged.
    await prisma.$transaction(
      async (tx) => {
        const deleted = await documentRepository.delete(workspaceId, documentId, tx);
        if (!deleted) {
          throw new NotFoundError("Document not found");
        }

        await commentRepository.deleteByTarget(CommentTargetType.DOCUMENT, documentId, tx);
      },
      {
        maxWait: 10000,
        timeout: 10000,
      },
    );

    // Post-commit: close the live editing session, if any (its unsaved edits are discarded)
    collaborationHooks.documentsDeleted([documentId]);

    // The document row is gone, so its id goes in `data` rather than the foreign-key column
    await activityRecorder.record({
      workspaceId,
      actorId: actorUserId,
      type: ActivityEventType.DOCUMENT_DELETED,
      data: { documentId, documentName: before?.name ?? null },
    });

    return { message: "Document deleted successfully" };
  }

  /**
   * Retrieves documents directly shared with the authenticated user.
   *
   * Business & Security Invariants:
   * 1. Restricted strictly to direct DocumentAccess grants (workspace-only access does not qualify).
   * 2. Scoped to the authenticated actor's userId (never accepted from untrusted client input).
   * 3. Forwards pagination, search, and sorting to database-level queries in documentRepository.
   * 4. Converts raw database records to safe, sanitized public DTOs.
   */
  async getSharedWithMe(
    userId: string,
    query: ListSharedWithMeQueryInput = {
      page: 1,
      limit: 20,
      sortBy: "sharedAt",
      sortOrder: "desc",
    },
  ): Promise<PaginatedSharedWithMeDTO> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;
    const take = limit;

    const [records, total] = await Promise.all([
      documentRepository.findSharedWithMe(userId, {
        search: query.search,
        sortBy: query.sortBy,
        sortOrder: query.sortOrder,
        skip,
        take,
      }),
      documentRepository.countSharedWithMe(userId, query.search),
    ]);

    return toPaginatedSharedWithMeDTO(records, total, page, limit);
  }
}

export const documentService = new DocumentService();
