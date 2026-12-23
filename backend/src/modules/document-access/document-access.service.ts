import { prisma } from "../../lib/prisma.js";
import { Prisma, DocumentRole as PrismaDocumentRole, WorkspaceRole as PrismaWorkspaceRole, NotificationEventType} from "../../generated/prisma/client.js";
import { documentAccessRepository, DocumentAccessRepository } from "./document-access.repository.js";
import { documentRepository, DocumentRepository } from "../documents/document.repository.js";
import { membershipRepository, MembershipRepository } from "../memberships/membership.repository.js";
import { getMembershipOrThrow } from "../memberships/membership.guard.js";
import { notificationService, NotificationService } from "../notifications/notification.service.js";
import { notificationSocketEmitter, type NotificationSocketEmitterInterface } from "../notifications/notification.socket-emitter.js";
import type { NotificationRecordWithActor } from "../notifications/notification.repository.js";
import { workspaceRepository, WorkspaceRepository } from "../workspace/workspace.repository.js";
import { toDocumentAccessDTO,type DocumentMemberAccessDTO,type DocumentAccessDTO,type MyDocumentAccessDTO,type WorkspaceRole,type DocumentRole,type EffectiveAccess,type AccessSource,} from "./document-access.dto.js";
import type { SetDocumentAccessInput } from "./document-access.validator.js";
import { NotFoundError, ForbiddenError, BadRequestError, ConflictError } from "../../errors/app.error.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";

/**
 * Result contract of the central document access resolver.
 */
export interface ResolvedDocumentAccess {
  userId: string;
  workspaceRole: WorkspaceRole;
  documentRole: DocumentRole | null;
  effectiveAccess: EffectiveAccess;
  accessSource: AccessSource;
  canRead: boolean;
  canComment: boolean;
  canEdit: boolean;
  canManageAccess: boolean;
  canShare: boolean;
  /** Rename the document: requires canEdit. */
  canRename: boolean;
  /** Move the document between folders: canEdit AND workspace role OWNER/ADMIN/EDITOR. */
  canMove: boolean;
  /** Delete the document: canEdit AND workspace role OWNER/ADMIN/EDITOR. */
  canDelete: boolean;
  isOverridden: boolean;
}

/**
 * Metadata capabilities derived from effective edit access and the workspace role.
 * Moving and deleting change workspace-owned structure, so a document-level EDITOR
 * grant on a workspace VIEWER allows renaming but not moving or deleting.
 */
function metadataCapabilities(canEdit: boolean, workspaceRole: WorkspaceRole) {
  const hasWorkspaceWriteRole =
    workspaceRole === "OWNER" || workspaceRole === "ADMIN" || workspaceRole === "EDITOR";
  return {
    canRename: canEdit,
    canMove: canEdit && hasWorkspaceWriteRole,
    canDelete: canEdit && hasWorkspaceWriteRole,
  };
}

/**
 * Single source of truth for effective document capabilities, given a member's workspace
 * role and their document-level override role (if any). Pure: no lookups.
 * Used by resolveDocumentAccess() and by the sharing authorization check.
 * OWNER/ADMIN always resolve to ADMINISTRATOR; any override they hold is dormant.
 */
function computeEffectiveAccess(
  userId: string,
  workspaceRole: WorkspaceRole,
  overrideRole: DocumentRole | null,
): ResolvedDocumentAccess {
  if (workspaceRole === "OWNER" || workspaceRole === "ADMIN") {
    return {
      userId,
      workspaceRole,
      documentRole: null,
      effectiveAccess: "ADMINISTRATOR",
      accessSource: "WORKSPACE",
      canRead: true,
      canComment: true,
      canEdit: true,
      canManageAccess: true,
      canShare: true,
      ...metadataCapabilities(true, workspaceRole),
      isOverridden: false,
    };
  }

  if (overrideRole) {
    const isEditor = overrideRole === "EDITOR";
    return {
      userId,
      workspaceRole,
      documentRole: overrideRole,
      effectiveAccess: overrideRole,
      accessSource: "DOCUMENT",
      canRead: true,
      canComment: overrideRole === "COMMENTER" || isEditor,
      canEdit: isEditor,
      canManageAccess: false,
      canShare: isEditor,
      ...metadataCapabilities(isEditor, workspaceRole),
      isOverridden: true,
    };
  }

  const isEditor = workspaceRole === "EDITOR";
  return {
    userId,
    workspaceRole,
    documentRole: null,
    effectiveAccess: workspaceRole as EffectiveAccess,
    accessSource: "WORKSPACE",
    canRead: true,
    canComment: isEditor,
    canEdit: isEditor,
    canManageAccess: false,
    canShare: isEditor,
    ...metadataCapabilities(isEditor, workspaceRole),
    isOverridden: false,
  };
}

/** Document permission ordering used to decide whether a non-admin grant is an upgrade. */
const DOCUMENT_ROLE_RANK: Record<DocumentRole, number> = {
  VIEWER: 1,
  COMMENTER: 2,
  EDITOR: 3,
};

/** Rank of the document permission a member inherits from their workspace role (no override). */
function inheritedDocumentRank(workspaceRole: "EDITOR" | "VIEWER"): number {
  return DOCUMENT_ROLE_RANK[workspaceRole === "EDITOR" ? "EDITOR" : "VIEWER"];
}

export class DocumentAccessService {
  constructor(
    private readonly documentAccessRepo: DocumentAccessRepository = documentAccessRepository,
    private readonly docRepo: DocumentRepository = documentRepository,
    private readonly membershipRepo: MembershipRepository = membershipRepository,
    private readonly notifService: NotificationService = notificationService,
    private readonly workspaceRepo: WorkspaceRepository = workspaceRepository,
    private readonly db: typeof prisma = prisma,
    private readonly notificationEmitter: NotificationSocketEmitterInterface = notificationSocketEmitter,
  ) {}

  /** Actor's membership, or 404 "Workspace not found" (anti-enumeration). MAINT-02. */
  private requireMembership(
    workspaceId: string,
    actorUserId: string,
    client: Prisma.TransactionClient | typeof prisma = this.db,
  ) {
    return getMembershipOrThrow(this.membershipRepo, workspaceId, actorUserId, client);
  }

  /**
   * Helper to assert that the actor is authorized to manage document access.
   * Only workspace OWNER and ADMIN have access-management authority.
   */
  private assertCanManageAccess(
    role: PrismaWorkspaceRole | WorkspaceRole,
  ): void {
    if (role !== "OWNER" && role !== "ADMIN") {
      throw new ForbiddenError(
        "You do not have permission to manage document access in this workspace",
      );
    }
  }

  /**
   * Helper to assert that the actor is authorized to share a document or manage its access.
   *
   * Sharing Authorization Policy:
   * 1. Workspace OWNER & ADMIN hold sovereign access-management authority:
   *    - Can grant VIEWER, COMMENTER, or EDITOR
   *    - Can update or revoke existing permissions
   * 2. Non-admin sharers (effective `canShare`, i.e. document EDITOR):
   *    - May only CREATE an override that strictly increases the target's current
   *      effective permission (VIEWER=1 < COMMENTER=2 < EDITOR=3); equal or lower is rejected
   *    - CANNOT grant EDITOR
   *    - CANNOT update existing permissions
   *    - CANNOT revoke existing permissions
   * 3. Members without `canShare` (document COMMENTER & VIEWER):
   *    - CANNOT share, update, or revoke access
   */
  private async assertCanShareDocument(
    actorMembership: { role: WorkspaceRole | PrismaWorkspaceRole },
    actorUserId: string,
    documentId: string,
    requestedRole: DocumentRole,
    isExistingOverride: boolean,
    targetWorkspaceRole: "EDITOR" | "VIEWER",
    client: Prisma.TransactionClient | typeof prisma = this.db,
  ): Promise<void> {
    const wsRole = actorMembership.role as WorkspaceRole;

    // Workspace OWNER and ADMIN hold sovereign access-management authority
    if (wsRole === "OWNER" || wsRole === "ADMIN") {
      return;
    }

    // Actor's effective capability, computed exactly as resolveDocumentAccess() does
    const actorOverride = await this.documentAccessRepo.findByDocumentAndUser(
      documentId,
      actorUserId,
      client,
    );
    const actorAccess = computeEffectiveAccess(
      actorUserId,
      wsRole,
      actorOverride ? (actorOverride.role as DocumentRole) : null,
    );

    if (!actorAccess.canShare) {
      throw new ForbiddenError(
        "You do not have permission to share this document",
      );
    }

    // Invariant 1: non-admin sharers cannot update existing permissions
    if (isExistingOverride) {
      throw new ForbiddenError(
        "Document editors cannot update existing document access permissions",
      );
    }

    // Invariant 2: non-admin sharers cannot grant EDITOR permission
    if (requestedRole === "EDITOR") {
      throw new ForbiddenError(
        "Document editors cannot grant editor permissions",
      );
    }

    // Invariant 3: a share may only add access. The target has no override (Invariant 1),
    // so their current effective permission is the one inherited from their workspace role.
    if (DOCUMENT_ROLE_RANK[requestedRole] <= inheritedDocumentRank(targetWorkspaceRole)) {
      throw new ForbiddenError(
        "Document editors can only grant access that increases a member's permission",
      );
    }
  }

  /**
   * Helper to verify that a document exists within the specified workspace.
   */
  private async getDocumentOrThrow(
    workspaceId: string,
    documentId: string,
    client: Prisma.TransactionClient | typeof prisma = this.db,
  ) {
    const document = await this.docRepo.findById(
      workspaceId,
      documentId,
      client,
    );
    if (!document) {
      throw new NotFoundError("Document not found");
    }
    return document;
  }

  /**
   * Helper to verify that a target user is an active member of the workspace.
   */
  private async getTargetMembershipOrThrow(
    workspaceId: string,
    targetUserId: string,
    client: Prisma.TransactionClient | typeof prisma = this.db,
  ) {
    const targetMembership = await this.membershipRepo.findMembership(
      workspaceId,
      targetUserId,
      client,
    );

    if (!targetMembership) {
      throw new NotFoundError("Member not found in this workspace");
    }

    return targetMembership;
  }

  /**
   * Retrieves access information for all workspace members on a specific document.
   * Powers the "Manage Access" UI.
   *
   * Authorization (API-06): anyone who may share the document may see who has access to it,
   * i.e. effective `canShare` from resolveDocumentAccess() — OWNER/ADMIN, and any effective
   * document EDITOR (inherited or via override). Viewing does not widen management: updating
   * and removing overrides stay OWNER/ADMIN-only. Every authorized viewer gets the same list.
   *
   * Order: non-member → 404, missing/cross-workspace document → 404 (both from the resolver),
   * no canShare → 403; members and overrides are only loaded after authorization succeeds.
   *
   * Query Strategy:
   * Uses a constant-query approach (validation queries + 2 bulk queries for members
   * and overrides) and merges them in memory, completely eliminating N+1 queries.
   */
  async getDocumentAccess(
    workspaceId: string,
    actorUserId: string,
    documentId: string,
  ): Promise<DocumentMemberAccessDTO[]> {
    // 1–2. Membership (404), document within this workspace (404), then effective access
    const actorAccess = await this.resolveDocumentAccess(
      workspaceId,
      documentId,
      actorUserId,
    );
    if (!actorAccess.canShare) {
      throw new ForbiddenError(
        "You do not have permission to view access for this document",
      );
    }

    // 3. Bulk load workspace members and document overrides
    const members = await this.membershipRepo.findWorkspaceMembers(workspaceId);
    const overrides =
      await this.documentAccessRepo.findByDocumentId(documentId);

    // 4. Index overrides by userId for O(1) in-memory lookup
    const overrideMap = new Map<string, DocumentRole>(
      overrides.map((o) => [o.userId, o.role as DocumentRole]),
    );

    // 5. Merge members and overrides into DocumentMemberAccessDTO
    return members.map((member) => {
      const wsRole = member.role as WorkspaceRole;
      const explicitRole = overrideMap.get(member.userId);

      // Sovereign roles (OWNER / ADMIN) always resolve to ADMINISTRATOR.
      // Any existing DocumentAccess record in the database is dormant while they
      // hold OWNER/ADMIN status, and will become active again only if the user
      // is later demoted to EDITOR or VIEWER. Existing overrides are not deleted.
      if (wsRole === "OWNER" || wsRole === "ADMIN") {
        return {
          userId: member.userId,
          email: member.user.email,
          name: member.user.name,
          workspaceRole: wsRole,
          documentRole: null,
          effectiveAccess: "ADMINISTRATOR",
          accessSource: "WORKSPACE",
        };
      }

      // Explicit document override takes precedence
      if (explicitRole) {
        return {
          userId: member.userId,
          email: member.user.email,
          name: member.user.name,
          workspaceRole: wsRole,
          documentRole: explicitRole,
          effectiveAccess: explicitRole,
          accessSource: "DOCUMENT",
        };
      }

      // Default inherited workspace access
      return {
        userId: member.userId,
        email: member.user.email,
        name: member.user.name,
        workspaceRole: wsRole,
        documentRole: null,
        effectiveAccess: wsRole as EffectiveAccess,
        accessSource: "WORKSPACE",
      };
    });
  }

  /**
   * Idempotently sets or updates a document-level access override for a target user.
   * Backward-compatible form of setDocumentAccessWithOutcome: returns only the access DTO.
   */
  async setDocumentAccess(
    workspaceId: string,
    actorUserId: string,
    documentId: string,
    targetUserId: string,
    input: SetDocumentAccessInput,
  ): Promise<DocumentAccessDTO> {
    const { access } = await this.setDocumentAccessWithOutcome(
      workspaceId,
      actorUserId,
      documentId,
      targetUserId,
      input,
    );
    return access;
  }

  /**
   * Idempotently sets or updates a document-level access override for a target user, and
   * reports whether a new override was inserted (API-07: the controller returns 201 for a
   * creation and 200 for an update or no-op).
   * - created: true  — no override existed and one was inserted (createAccess).
   * - created: false — an existing override was updated to a new role, or already had the
   *   requested role (no-op: nothing written, nothing notified).
   * Transactional coordination: mutations and notification insertion share the exact same tx.
   * The persisted notification is pushed over Socket.IO only after the commit (RT-02).
   */
  async setDocumentAccessWithOutcome(
    workspaceId: string,
    actorUserId: string,
    documentId: string,
    targetUserId: string,
    input: SetDocumentAccessInput,
  ): Promise<{ access: DocumentAccessDTO; created: boolean }> {
    const { notification, ...outcome } = await this.db.$transaction(
      async (tx) => {
      // 1. Self-sharing guard
      if (actorUserId === targetUserId) {
        throw new BadRequestError("You cannot share a document with yourself");
      }

      // 2. Verify actor membership in the workspace
      const actorMembership = await this.requireMembership(
        workspaceId,
        actorUserId,
        tx,
      );

      // 3. Verify document belongs to this workspace using tx
      const document = await this.getDocumentOrThrow(
        workspaceId,
        documentId,
        tx,
      );

      // 4. Lock the target's membership row for the rest of this transaction, then read it.
      //    Serializes with changeMemberRole/removeMember/leave (which write/lock the same row),
      //    so the permission comparison below cannot use a stale workspace role and an
      //    override cannot be created for a member who is concurrently being removed.
      const lockedTarget = await this.membershipRepo.lockMembershipForUpdate(
        workspaceId,
        targetUserId,
        tx,
      );
      if (!lockedTarget) {
        throw new NotFoundError("Member not found in this workspace");
      }
      const targetMembership = await this.getTargetMembershipOrThrow(
        workspaceId,
        targetUserId,
        tx,
      );

      // 5. Invariant: Cannot set document access overrides on workspace OWNER or ADMIN
      if (
        targetMembership.role === "OWNER" ||
        targetMembership.role === "ADMIN"
      ) {
        throw new BadRequestError(
          "Cannot set document access overrides for workspace owners or admins",
        );
      }

      // 6. Read existing override
      const existingOverride =
        await this.documentAccessRepo.findByDocumentAndUser(
          documentId,
          targetUserId,
          tx,
        );

      // 7. Assert actor's sharing authority according to final sharing policy
      await this.assertCanShareDocument(
        actorMembership,
        actorUserId,
        documentId,
        input.role as DocumentRole,
        Boolean(existingOverride),
        targetMembership.role as "EDITOR" | "VIEWER",
        tx,
      );

      // 8. No-op guard: if override exists with exact same role, do not write or notify
      if (existingOverride && existingOverride.role === input.role) {
        return {
          access: toDocumentAccessDTO({
            id: existingOverride.id,
            documentId: existingOverride.documentId,
            userId: existingOverride.userId,
            role: existingOverride.role as DocumentRole,
            sharedById: existingOverride.sharedById,
            lastModifiedById: existingOverride.lastModifiedById,
            createdAt: existingOverride.createdAt,
            updatedAt: existingOverride.updatedAt,
          }),
          created: false,
          notification: null,
        };
      }

      const workspace = await this.workspaceRepo.findById(workspaceId, tx);
      if (!workspace) {
        throw new NotFoundError("Workspace not found");
      }
      const workspaceName = workspace.name;

      if (!existingOverride) {
        // 9. No override exists: Create override recording actorUserId as sharedById.
        //    A concurrent share may insert the same (documentId, userId) first; map only that
        //    unique violation to 409. Throwing rolls back the whole transaction (no notification).
        let access: Awaited<ReturnType<DocumentAccessRepository["createAccess"]>>;
        try {
          access = await this.documentAccessRepo.createAccess(
            documentId,
            targetUserId,
            input.role as PrismaDocumentRole,
            actorUserId,
            tx,
          );
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2002"
          ) {
            throw new ConflictError(
              "Document access was changed concurrently. Please refresh and try again.",
            );
          }
          throw error;
        }

        // Emit DOCUMENT_ACCESS_OVERRIDE_CREATED using the exact same tx
        const notification = await this.notifService.createNotification(tx, {
          eventType: NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED,
          recipientId: targetUserId,
          actorId: actorUserId,
          workspaceId,
          documentId,
          data: {
            documentTitle: document.name,
            workspaceName,
            role: input.role as DocumentRole,
          },
        });

        return {
          access: toDocumentAccessDTO({
            id: access.id,
            documentId: access.documentId,
            userId: access.userId,
            role: access.role as DocumentRole,
            sharedById: access.sharedById,
            lastModifiedById: access.lastModifiedById,
            createdAt: access.createdAt,
            updatedAt: access.updatedAt,
          }),
          created: true,
          notification,
        };
      } else {
        // 10. Override exists with different role: Update override. Preserves the original
        //     sharedById and createdAt; records the actor as lastModifiedById.
        const previousRole = existingOverride.role as DocumentRole;
        const access = await this.documentAccessRepo.updateAccess(
          documentId,
          targetUserId,
          input.role as PrismaDocumentRole,
          previousRole,
          actorUserId,
          tx,
        );

        // Emit DOCUMENT_ACCESS_OVERRIDE_CHANGED using the exact same tx
        const notification = await this.notifService.createNotification(tx, {
          eventType: NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CHANGED,
          recipientId: targetUserId,
          actorId: actorUserId,
          workspaceId,
          documentId,
          data: {
            documentTitle: document.name,
            workspaceName,
            role: input.role as DocumentRole,
            previousRole,
          },
        });

        return {
          access: toDocumentAccessDTO({
            id: access.id,
            documentId: access.documentId,
            userId: access.userId,
            role: access.role as DocumentRole,
            sharedById: access.sharedById,
            lastModifiedById: access.lastModifiedById,
            createdAt: access.createdAt,
            updatedAt: access.updatedAt,
          }),
          created: false,
          notification,
        };
      }
    },
    // Same budget as the other lock-taking transactions (moveFolder, deleteFolder). Since
    // AUTHZ-02 this transaction may legitimately wait on the target's membership row lock
    // (a concurrent changeMemberRole/removeMember), which counts against the timeout; the
    // 5s Prisma default leaves too little room for ~11 sequential round trips plus that wait.
    {
      maxWait: 10000,
      timeout: 10000,
    });

    // Post-commit: push the persisted notification to the target's personal room (RT-02), and
    // re-evaluate the target's edit permission in open documents (a notification means the
    // override was created or changed; a no-op writes and notifies nothing)
    if (notification) {
      this.notificationEmitter.emitNotificationsCreated([notification]);
      collaborationHooks.memberAccessChanged(workspaceId, targetUserId);
    }

    return outcome;
  }

  /**
   * Removes an explicit document-level access override.
   * Target user immediately reverts to their inherited workspace role.
   * Allows removal of an override even if the target user has already left the workspace.
   * The persisted notification (active members only) is pushed over Socket.IO only after the
   * commit (RT-02).
   */
  async removeDocumentAccess(
    workspaceId: string,
    actorUserId: string,
    documentId: string,
    targetUserId: string,
  ): Promise<{ message: string }> {
    const { result, notification } = await this.db.$transaction(async (tx) => {
      // 1. Verify actor membership & admin authority
      const actorMembership = await this.requireMembership(
        workspaceId,
        actorUserId,
        tx,
      );
      this.assertCanManageAccess(actorMembership.role);

      // 2. Verify document belongs to this workspace
      const document = await this.getDocumentOrThrow(
        workspaceId,
        documentId,
        tx,
      );

      // 3. Retrieve the override's actual role and attempt guarded removal
      const existingOverride =
        await this.documentAccessRepo.findByDocumentAndUser(
          documentId,
          targetUserId,
          tx,
        );

      if (!existingOverride) {
        throw new NotFoundError("Document access override not found");
      }

      const previousRole = existingOverride.role as DocumentRole;

      const deleted = await this.documentAccessRepo.deleteAccess(
        documentId,
        targetUserId,
        previousRole,
        tx,
      );

      if (!deleted) {
        throw new NotFoundError("Document access override not found");
      }

      // 4. Check if target user has an active membership in this workspace
      const targetMembership = await this.membershipRepo.findMembership(
        workspaceId,
        targetUserId,
        tx,
      );

      // 5. If target is an active member, emit DOCUMENT_ACCESS_OVERRIDE_REMOVED using tx
      let notification: NotificationRecordWithActor | null = null;
      if (targetMembership) {
        const workspace = await this.workspaceRepo.findById(workspaceId, tx);
        if (!workspace) {
          throw new NotFoundError("Workspace not found");
        }
        notification = await this.notifService.createNotification(tx, {
          eventType: NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_REMOVED,
          recipientId: targetUserId,
          actorId: actorUserId,
          workspaceId,
          documentId,
          data: {
            documentTitle: document.name,
            workspaceName: workspace.name,
            previousOverrideRole: deleted.role as DocumentRole,
            resultingInheritedRole: targetMembership.role as WorkspaceRole,
          },
        });
      }
      // If target is a former member, allow removal but suppress notification

      return {
        result: { message: "Document access override removed successfully" },
        notification,
      };
    });

    // 6. Post-commit: push the persisted notification to the target's personal room (RT-02)
    if (notification) {
      this.notificationEmitter.emitNotificationsCreated([notification]);
    }
    // The override is gone: the target falls back to their workspace role in open documents
    collaborationHooks.memberAccessChanged(workspaceId, targetUserId);

    return result;
  }

  /**
   * The actor's own access to a document (GET .../access/me). Same resolver as every
   * authorization check, so the answer matches what the server enforces.
   * Non-member → 404 "Workspace not found"; document missing or in another workspace → 404.
   */
  async getMyDocumentAccess(
    workspaceId: string,
    documentId: string,
    actorUserId: string,
  ): Promise<MyDocumentAccessDTO> {
    const access = await this.resolveDocumentAccess(workspaceId, documentId, actorUserId);
    return {
      workspaceRole: access.workspaceRole,
      documentRole: access.documentRole,
      effectiveAccess: access.effectiveAccess,
      accessSource: access.accessSource,
      canRead: access.canRead,
      canComment: access.canComment,
      canEdit: access.canEdit,
      canShare: access.canShare,
      canManageAccess: access.canManageAccess,
      canRename: access.canRename,
      canMove: access.canMove,
      canDelete: access.canDelete,
    };
  }

  /**
   * Central reusable effective-access resolver.
   * Evaluates effective capabilities for any user on a given document.
   */
  async resolveDocumentAccess(
    workspaceId: string,
    documentId: string,
    userId: string,
    client: Prisma.TransactionClient | typeof prisma = this.db,
  ): Promise<ResolvedDocumentAccess> {
    // 1. Verify workspace membership (anti-enumeration)
    const membership = await this.membershipRepo.findMembership(
      workspaceId,
      userId,
      client,
    );

    if (!membership) {
      throw new NotFoundError("Workspace not found");
    }

    // 2. Verify document belongs to this workspace
    const document = await this.docRepo.findById(workspaceId, documentId, client);
    if (!document) {
      throw new NotFoundError("Document not found");
    }

    const wsRole = membership.role as WorkspaceRole;

    // 3. Workspace OWNER and ADMIN hold sovereign authority across all documents.
    // They always resolve to ADMINISTRATOR. Any existing DocumentAccess record in the
    // database remains dormant and ineffective while the user holds OWNER/ADMIN status
    // (so it is not even read). If demoted later to EDITOR or VIEWER, it becomes active.
    if (wsRole === "OWNER" || wsRole === "ADMIN") {
      return computeEffectiveAccess(userId, wsRole, null);
    }

    // 4. Explicit document-level override (if any), else the inherited workspace role
    const override = await this.documentAccessRepo.findByDocumentAndUser(
      documentId,
      userId,
      client,
    );

    return computeEffectiveAccess(
      userId,
      wsRole,
      override ? (override.role as DocumentRole) : null,
    );
  }

  /**
   * Bulk capability check: returns the IDs (from `documentIds`) on which the user does
   * NOT have effective `canDelete`. Uses the same computeEffectiveAccess() calculation as
   * resolveDocumentAccess(), with the user's overrides fetched in one query.
   *
   * Caller contract (this method performs no lookups of its own besides overrides):
   * - `workspaceRole` is the user's current role in the documents' workspace, read in the
   *   same transaction (ideally under a membership row lock).
   * - every ID in `documentIds` is a document of that workspace.
   */
  async findDocumentIdsWithoutDelete(
    userId: string,
    workspaceRole: WorkspaceRole | PrismaWorkspaceRole,
    documentIds: string[],
    client: Prisma.TransactionClient | typeof prisma = this.db,
  ): Promise<string[]> {
    if (documentIds.length === 0) {
      return [];
    }

    const wsRole = workspaceRole as WorkspaceRole;

    // OWNER/ADMIN overrides are dormant (exactly as in resolveDocumentAccess), so they are not read.
    const overrideByDocument = new Map<string, DocumentRole>();
    if (wsRole !== "OWNER" && wsRole !== "ADMIN") {
      const overrides = await this.documentAccessRepo.findByUserAndDocumentIds(
        userId,
        documentIds,
        client,
      );
      for (const override of overrides) {
        overrideByDocument.set(override.documentId, override.role as DocumentRole);
      }
    }

    return documentIds.filter(
      (documentId) =>
        !computeEffectiveAccess(userId, wsRole, overrideByDocument.get(documentId) ?? null)
          .canDelete,
    );
  }
}

export const documentAccessService = new DocumentAccessService();
