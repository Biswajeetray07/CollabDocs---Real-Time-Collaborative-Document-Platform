import { prisma } from "../../lib/prisma.js";
import { membershipRepository,MembershipRepository,} from "./membership.repository.js";
import { getMembershipOrThrow } from "./membership.guard.js";
import { notificationService, NotificationService,} from "../notifications/notification.service.js";
import { workspaceRepository,WorkspaceRepository,} from "../workspace/workspace.repository.js";
import { documentAccessRepository, DocumentAccessRepository,} from "../document-access/document-access.repository.js";
import { toWorkspaceMemberDTO, toWorkspaceMemberListDTO, type WorkspaceMemberDTO,} from "./membership.dto.js";
import type {ChangeRoleInput,TransferOwnershipInput,} from "./membership.validator.js";
import {
  WorkspaceRole,
  NotificationEventType,
  ActivityEventType,
} from "../../generated/prisma/client.js";
import { NotFoundError, ForbiddenError,BadRequestError} from "../../errors/app.error.js";
import { logger } from "../../lib/logger.js";
import {
  membershipSocketEmitter,
  type MembershipSocketEmitterInterface,
} from "./membership.socket-emitter.js";
import {
  notificationSocketEmitter,
  type NotificationSocketEmitterInterface,
} from "../notifications/notification.socket-emitter.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";
import { activityRecorder } from "../activity/activity.recorder.js";

export class MembershipService {
  constructor(
    private readonly membershipRepo: MembershipRepository = membershipRepository,
    private readonly notifService: NotificationService = notificationService,
    private readonly workspaceRepo: WorkspaceRepository = workspaceRepository,
    private readonly docAccessRepo: DocumentAccessRepository = documentAccessRepository,
    private readonly db: typeof prisma = prisma,
    private readonly membershipEmitter: MembershipSocketEmitterInterface = membershipSocketEmitter,
    private readonly notificationEmitter: NotificationSocketEmitterInterface = notificationSocketEmitter,
  ) {}

  /**
   * Lists all members belonging to a workspace.
   *
   * Security & Tenant Isolation:
   * Any workspace member (OWNER, ADMIN, EDITOR, VIEWER) can view the member list.
   * If the actor is NOT a member, return 404 NotFoundError to prevent tenant enumeration.
   */
  async listMembers(
    actorUserId: string,
    workspaceId: string,
  ): Promise<WorkspaceMemberDTO[]> {
    // 1. Verify that the requesting actor belongs to the workspace
    await getMembershipOrThrow(this.membershipRepo, workspaceId, actorUserId);

    // 2. Fetch all workspace members
    const members = await this.membershipRepo.findWorkspaceMembers(workspaceId);

    // 3. Project raw DB records into safe public DTOs
    return toWorkspaceMemberListDTO(members);
  }

  /**
   * Changes the role of an existing workspace member.
   *
   * Business Rules & Hierarchy:
   * - Actor cannot change their own role.
   * - Cannot assign OWNER or modify an OWNER through this endpoint (use transfer-ownership).
   * - OWNER can set any non-owner to ADMIN, EDITOR, or VIEWER.
   * - ADMIN can toggle EDITOR <-> VIEWER.
   * - ADMIN cannot modify another ADMIN or promote anyone to ADMIN.
   * - EDITOR and VIEWER cannot change roles.
   *
   * Transactional Coordination:
   * Runs inside an atomic transaction, emits WORKSPACE_ROLE_CHANGED using the same tx.
   * The persisted notification is pushed over Socket.IO only after the commit (RT-02).
   */
  async changeMemberRole(
    actorUserId: string,
    workspaceId: string,
    targetUserId: string,
    input: ChangeRoleInput,
  ): Promise<WorkspaceMemberDTO> {
    // 1. Invariant: Cannot change your own role
    if (actorUserId === targetUserId) {
      throw new BadRequestError("You cannot change your own role");
    }

    // 2. Invariant: Cannot assign OWNER via standard role endpoint
    if (input.role === WorkspaceRole.OWNER) {
      throw new BadRequestError(
        "Cannot assign OWNER role through this endpoint. Use transfer ownership.",
      );
    }

    // Set only when the role actually changed (for the activity feed, after the commit)
    // (`as` keeps TypeScript from narrowing it to null: it is assigned inside the callback)
    let changedFromRole = null as WorkspaceRole | null;

    const { member, notification } = await this.db.$transaction(async (tx) => {
      // 3. Load actor membership
      const actorMembership = await getMembershipOrThrow(
        this.membershipRepo,
        workspaceId,
        actorUserId,
        tx,
      );

      // 4. Load target membership
      const targetMembership = await this.membershipRepo.findMembership(
        workspaceId,
        targetUserId,
        tx,
      );

      if (!targetMembership) {
        throw new NotFoundError("Member not found in this workspace");
      }

      // 5. Invariant: Cannot modify the workspace OWNER via this endpoint
      if (targetMembership.role === WorkspaceRole.OWNER) {
        throw new BadRequestError(
          "Cannot modify the workspace owner's role through this endpoint. Use transfer ownership.",
        );
      }

      // 6. Evaluate Role Hierarchy
      if (actorMembership.role === WorkspaceRole.OWNER) {
        // OWNER has full authority over ADMIN, EDITOR, VIEWER
      } else if (actorMembership.role === WorkspaceRole.ADMIN) {
        // ADMIN cannot modify another ADMIN
        if (targetMembership.role === WorkspaceRole.ADMIN) {
          throw new ForbiddenError("Admins cannot modify another Admin");
        }

        // ADMIN cannot promote anyone to ADMIN
        if (input.role === WorkspaceRole.ADMIN) {
          throw new ForbiddenError("Admins cannot promote members to Admin");
        }
        // ADMIN is permitted to toggle between EDITOR <-> VIEWER
      } else {
        // EDITOR and VIEWER have zero role-management permissions
        throw new ForbiddenError(
          "You do not have permission to change member roles",
        );
      }

      // 7. No-op guard: If requested role equals target's current role, return without write or notification
      if (input.role === targetMembership.role) {
        return { member: toWorkspaceMemberDTO(targetMembership), notification: null };
      }

      const previousRole = targetMembership.role;

      // 8. Persist updated role in database using optimistic role-lock within tx
      const updated = await this.membershipRepo.updateMembershipRole(
        targetMembership.id,
        input.role,
        previousRole, // expectedCurrentRole guard
        tx,
      );

      // 9. Emit WORKSPACE_ROLE_CHANGED notification using same tx
      const workspace = await this.workspaceRepo.findById(workspaceId, tx);
      if (!workspace) {
        throw new NotFoundError("Workspace not found");
      }
      const notification = await this.notifService.createNotification(tx, {
        eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
        recipientId: targetUserId,
        actorId: actorUserId,
        workspaceId,
        data: {
          workspaceName: workspace.name,
          role: input.role,
          previousRole,
        },
      });

      changedFromRole = previousRole;
      return { member: toWorkspaceMemberDTO(updated), notification };
    });

    // 10. Post-commit: push the persisted notification to the target's personal room (RT-02),
    //     and re-evaluate the target's edit permission in open documents (no-op unchanged role)
    if (notification) {
      this.notificationEmitter.emitNotificationsCreated([notification]);
      collaborationHooks.memberAccessChanged(workspaceId, targetUserId);
    }

    if (changedFromRole) {
      await activityRecorder.record({
        workspaceId,
        actorId: actorUserId,
        type: ActivityEventType.MEMBER_ROLE_CHANGED,
        subjectUserId: targetUserId,
        data: { role: input.role, previousRole: changedFromRole },
      });
    }

    return member;
  }

  /**
   * Removes an existing member from a workspace.
   *
   * Business Rules:
   * - Cannot remove self (use leave workspace endpoint).
   * - Cannot remove the workspace OWNER.
   * - OWNER can remove ADMIN, EDITOR, VIEWER.
   * - ADMIN can remove EDITOR, VIEWER (cannot remove another ADMIN).
   * - EDITOR and VIEWER cannot remove members.
   */
  async removeMember(
    actorUserId: string,
    workspaceId: string,
    targetUserId: string,
  ): Promise<{ message: string }> {
    // 1. Invariant: Cannot remove yourself via kick endpoint
    if (actorUserId === targetUserId) {
      throw new BadRequestError(
        "Use the leave workspace endpoint to remove yourself",
      );
    }

    // The removed member's role, for the activity feed after the commit
    let removedRole = null as WorkspaceRole | null;

    const result = await this.db.$transaction(
      async (tx) => {
      // 2. Load actor membership inside tx
      const actorMembership = await getMembershipOrThrow(
        this.membershipRepo,
        workspaceId,
        actorUserId,
        tx,
      );

      // 3. Lock, then load, the target membership inside tx. Lock order (membership row before
      //    document_access rows) matches setDocumentAccess, so the two serialize without
      //    deadlocking and no override can be created for this member mid-removal.
      await this.membershipRepo.lockMembershipForUpdate(workspaceId, targetUserId, tx);
      const targetMembership = await this.membershipRepo.findMembership(
        workspaceId,
        targetUserId,
        tx,
      );

      if (!targetMembership) {
        throw new NotFoundError("Member not found in this workspace");
      }

      // 4. Invariant: Sole Owner cannot be removed
      if (targetMembership.role === WorkspaceRole.OWNER) {
        throw new BadRequestError("The workspace owner cannot be removed");
      }

      // 5. Evaluate removal authority
      if (actorMembership.role === WorkspaceRole.OWNER) {
        // OWNER can remove ADMIN, EDITOR, VIEWER
      } else if (actorMembership.role === WorkspaceRole.ADMIN) {
        // ADMIN cannot remove another ADMIN
        if (targetMembership.role === WorkspaceRole.ADMIN) {
          throw new ForbiddenError("Admins cannot remove other Admins");
        }
        // ADMIN can remove EDITOR or VIEWER
      } else {
        // EDITOR and VIEWER cannot remove anyone
        throw new ForbiddenError("You do not have permission to remove members");
      }

      // 6. Delete target's document-access overrides for this workspace
      await this.docAccessRepo.deleteByUserAndWorkspace(
        workspaceId,
        targetUserId,
        tx,
      );

      // 7. Delete the membership row using optimistic role-lock
      await this.membershipRepo.deleteMembership(
        targetMembership.id,
        targetMembership.role, // expectedCurrentRole guard
        tx,
      );

      removedRole = targetMembership.role;
      return { message: "Member removed successfully" };
    },
    // Transaction reliability (DATA-05 follow-up): this transaction may legitimately wait on the
    // target's membership row lock held by a concurrent setDocumentAccess, and that wait counts
    // against the timeout. Same budget as setDocumentAccess / deleteFolder / deleteWorkspace.
    {
      maxWait: 10000,
      timeout: 10000,
    });

    // 8. Post-commit: Evict user sockets from workspace chat and notify personal room
    try {
      await this.membershipEmitter.emitMembershipRevoked(
        targetUserId,
        workspaceId,
        "REMOVED",
      );
    } catch (err) {
      logger.error(
        { err, targetUserId, workspaceId, actorUserId },
        "Failed to emit workspace membership revoked event after member removal",
      );
    }

    await activityRecorder.record({
      workspaceId,
      actorId: actorUserId,
      type: ActivityEventType.MEMBER_REMOVED,
      subjectUserId: targetUserId,
      data: { role: removedRole },
    });

    return result;
  }

  /**
   * Atomically transfers workspace ownership to an existing member.
   *
   * Business Rules:
   * - Only the current OWNER can transfer ownership.
   * - Cannot transfer ownership to yourself.
   * - Target recipient must already be a member in this workspace.
   * - Atomically demotes current owner to ADMIN and promotes target to OWNER.
   * - Emits WORKSPACE_ROLE_CHANGED notification for the new owner within the same tx,
   *   pushed over Socket.IO only after the commit (RT-02). The demoted owner is the actor,
   *   so no notification is created for them.
   */
  async transferOwnership(
    actorUserId: string,
    workspaceId: string,
    input: TransferOwnershipInput,
  ): Promise<WorkspaceMemberDTO> {
    // 1. Invariant: Cannot transfer ownership to yourself
    if (actorUserId === input.userId) {
      throw new BadRequestError("You are already the owner of this workspace");
    }

    // The new owner's role before the transfer, for the activity feed after the commit
    let newOwnerPreviousRole = null as WorkspaceRole | null;

    const { member, notification } = await this.db.$transaction(async (tx) => {
      // 2. Load actor membership & verify OWNER role
      const actorMembership = await getMembershipOrThrow(
        this.membershipRepo,
        workspaceId,
        actorUserId,
        tx,
      );

      if (actorMembership.role !== WorkspaceRole.OWNER) {
        throw new ForbiddenError(
          "Only the workspace owner can transfer ownership",
        );
      }

      // 3. Load target membership & verify recipient belongs to this workspace
      const targetMembership = await this.membershipRepo.findMembership(
        workspaceId,
        input.userId,
        tx,
      );

      if (!targetMembership) {
        throw new NotFoundError(
          "Target user is not a member of this workspace",
        );
      }

      if (targetMembership.role === WorkspaceRole.OWNER) {
        throw new BadRequestError("Target user is already an owner");
      }

      const previousTargetRole = targetMembership.role;

      // 4. Perform atomic transactional handshake with conditional locking on tx
      const updatedNewOwner = await this.membershipRepo.transferOwnership(
        workspaceId,
        actorMembership.id,
        targetMembership.id,
        targetMembership.role,
        tx,
      );

      // 5. Create WORKSPACE_ROLE_CHANGED notification for new owner using same tx
      const workspace = await this.workspaceRepo.findById(workspaceId, tx);
      if (!workspace) {
        throw new NotFoundError("Workspace not found");
      }
      const notification = await this.notifService.createNotification(tx, {
        eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
        recipientId: input.userId,
        actorId: actorUserId,
        workspaceId,
        data: {
          workspaceName: workspace.name,
          role: WorkspaceRole.OWNER,
          previousRole: previousTargetRole,
        },
      });

      newOwnerPreviousRole = previousTargetRole;
      return { member: toWorkspaceMemberDTO(updatedNewOwner), notification };
    });

    // 6. Post-commit: push the persisted notification to the new owner's personal room (RT-02)
    if (notification) {
      this.notificationEmitter.emitNotificationsCreated([notification]);
    }
    // Both roles changed (OWNER → ADMIN, member → OWNER): re-evaluate them in open documents
    collaborationHooks.memberAccessChanged(workspaceId, input.userId);
    collaborationHooks.memberAccessChanged(workspaceId, actorUserId);

    await activityRecorder.record({
      workspaceId,
      actorId: actorUserId,
      type: ActivityEventType.OWNERSHIP_TRANSFERRED,
      subjectUserId: input.userId,
      data: { previousRole: newOwnerPreviousRole },
    });

    return member;
  }

  /**
   * Allows the authenticated user to voluntarily leave a workspace.
   *
   * Business Rules:
   * - Any non-owner member (ADMIN, EDITOR, VIEWER) can leave.
   * - The OWNER CANNOT leave without first transferring ownership or deleting the workspace.
   */
  async leaveWorkspace(
    actorUserId: string,
    workspaceId: string,
  ): Promise<{ message: string }> {
    // The departing member's role, for the activity feed after the commit
    let leftRole = null as WorkspaceRole | null;

    const result = await this.db.$transaction(async (tx) => {
      // 1. Lock, then load, the actor's own membership inside tx (same lock order as
      //    setDocumentAccess: membership row before document_access rows)
      await this.membershipRepo.lockMembershipForUpdate(workspaceId, actorUserId, tx);
      const actorMembership = await getMembershipOrThrow(
        this.membershipRepo,
        workspaceId,
        actorUserId,
        tx,
      );

      // 2. Invariant: The workspace owner cannot abandon the workspace
      if (actorMembership.role === WorkspaceRole.OWNER) {
        throw new BadRequestError(
          "The owner cannot leave the workspace. You must transfer ownership or delete the workspace.",
        );
      }

      // 3. Delete departing user's workspace-scoped document-access overrides
      await this.docAccessRepo.deleteByUserAndWorkspace(
        workspaceId,
        actorUserId,
        tx,
      );

      // 4. Delete own membership using optimistic role-lock
      await this.membershipRepo.deleteMembership(
        actorMembership.id,
        actorMembership.role, // expectedCurrentRole guard
        tx,
      );

      leftRole = actorMembership.role;
      return { message: "Successfully left the workspace" };
    });

    // 5. Post-commit: Evict user sockets from workspace chat and notify personal room
    try {
      await this.membershipEmitter.emitMembershipRevoked(
        actorUserId,
        workspaceId,
        "LEFT",
      );
    } catch (err) {
      logger.error(
        { err, actorUserId, workspaceId },
        "Failed to emit workspace membership revoked event after member left",
      );
    }

    await activityRecorder.record({
      workspaceId,
      actorId: actorUserId,
      type: ActivityEventType.MEMBER_LEFT,
      subjectUserId: actorUserId,
      data: { role: leftRole },
    });

    return result;
  }
}

export const membershipService = new MembershipService();
