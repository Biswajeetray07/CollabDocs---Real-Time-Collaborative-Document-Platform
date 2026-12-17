import { prisma } from "../../lib/prisma.js";
import { Prisma, WorkspaceRole, WorkspaceInvitationStatus, NotificationEventType, ActivityEventType,} from "../../generated/prisma/client.js";
import { activityRecorder } from "../activity/activity.recorder.js";
import { invitationMailer } from "./invitation-mailer.js";
import {WorkspaceInvitationRepository,workspaceInvitationRepository,} from "./workspace-invitation.repository.js";
import {NotificationService,notificationService,} from "../notifications/notification.service.js";
import { notificationSocketEmitter, type NotificationSocketEmitterInterface } from "../notifications/notification.socket-emitter.js";
import type { NotificationRecordWithActor } from "../notifications/notification.repository.js";
import {toWorkspaceInvitationDTO,toWorkspaceInvitationListDTO,type WorkspaceInvitationDTO,} from "./workspace-invitation.dto.js";
// MAINT-03: inputs arrive already validated and normalized by the route schemas (the
// validator's output types), so the service does not parse them again.
import type {CreateWorkspaceInvitationInput,ListReceivedInvitationsQueryInput,ListWorkspaceInvitationsQueryInput,RespondToInvitationInput,} from "./workspace-invitation.validator.js";
import { BadRequestError, NotFoundError, ForbiddenError, ConflictError,} from "../../errors/app.error.js";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Returned (not thrown) by the acceptance transaction when the invitation turned out to be
 * expired, so the transaction COMMITS its EXPIRED status update; the caller throws afterwards.
 * Throwing inside the transaction would roll that update back (DATA-06).
 */
const INVITATION_EXPIRED = Symbol("INVITATION_EXPIRED");

export class WorkspaceInvitationService {
  constructor(
    private readonly invitationRepo: WorkspaceInvitationRepository = workspaceInvitationRepository,
    private readonly notifService: NotificationService = notificationService,
    private readonly db: typeof prisma = prisma,
    private readonly notificationEmitter: NotificationSocketEmitterInterface = notificationSocketEmitter,
  ) {}

  /**
   * 1. Create invitation
   *
   * Business Rules:
   * - Only workspace OWNER or ADMIN can invite.
   * - Only EDITOR or VIEWER roles can be invited.
   * - Invite an existing registered user by normalized email.
   * - Inviter cannot invite themselves.
   * - Reject invitations to existing workspace members (ConflictError).
   * - Reject duplicate active pending invitations (ConflictError).
   * - Safely mark expired pending invitations as EXPIRED before creating replacement.
   * - Set expiration date to 7 days from creation.
   * - Atomically persists invitation and triggers in-app notification within the same transaction.
   * - Handles concurrent duplicate creation by catching P2002 unique constraint violations.
   */
  async createInvitation(
    actorUserId: string,
    validated: CreateWorkspaceInvitationInput,
  ): Promise<WorkspaceInvitationDTO> {

    // 1. Check actor's membership in the target workspace (Tenant Isolation)
    const actorMembership = await this.invitationRepo.findWorkspaceMembership(
      validated.workspaceId,
      actorUserId,
    );

    if (!actorMembership) {
      throw new NotFoundError("Workspace not found");
    }

    if (
      actorMembership.role !== WorkspaceRole.OWNER &&
      actorMembership.role !== WorkspaceRole.ADMIN
    ) {
      throw new ForbiddenError(
        "Only workspace OWNER or ADMIN can invite users",
      );
    }

    // 2. Resolve the email to an account, if any. The result must not change the
    //    externally observable outcome: unregistered emails are invited exactly like
    //    registered ones (anti-enumeration). Only internal linking/notification differ.
    const invitee = await this.invitationRepo.findUserByEmail(validated.email);

    if (invitee && invitee.id === actorUserId) {
      throw new BadRequestError("You cannot invite yourself to the workspace");
    }

    // 3. Ensure invitee is not already an active member of this workspace.
    //    Not an enumeration oracle: members (with emails) are already visible to the inviter.
    if (invitee) {
      const existingMembership =
        await this.invitationRepo.findWorkspaceMembership(
          validated.workspaceId,
          invitee.id,
        );

      if (existingMembership) {
        throw new ConflictError("User is already a member of this workspace");
      }
    }

    // 4. Check for duplicate pending invitations by email (registered or not)
    const pendingInvitation =
      await this.invitationRepo.findPendingInvitation(
        validated.workspaceId,
        validated.email,
      );

    if (pendingInvitation) {
      // If the pending invitation is expired, update it conditionally to EXPIRED to allow replacement
      if (pendingInvitation.expiresAt.getTime() <= Date.now()) {
        const expiryResult = await this.invitationRepo.updateStatusIfPending(
          pendingInvitation.id,
          WorkspaceInvitationStatus.EXPIRED,
        );

        if (expiryResult.count === 0) {
          throw new ConflictError(
            "The invitation was processed concurrently. Please try again.",
          );
        }
      } else {
        throw new ConflictError(
          "A pending invitation already exists for this user in this workspace",
        );
      }
    }

    // 5. Expiration date: exactly 7 days from now
    const expiresAt = new Date(Date.now() + SEVEN_DAYS_MS);

    // 6. Atomically persist invitation and dispatch notification in one transaction
    let created: {
      invitation: WorkspaceInvitationDTO;
      notification: NotificationRecordWithActor | null;
    };
    try {
      created = await this.db.$transaction(async (tx) => {
        if (invitee) {
          // Re-check membership inside the transaction to guard against concurrent membership creation
          const memberInTx = await this.invitationRepo.findWorkspaceMembership(
            validated.workspaceId,
            invitee.id,
            tx,
          );

          if (memberInTx) {
            throw new ConflictError("User is already a member of this workspace");
          }
        }

        const rawInvitation = await this.invitationRepo.createInvitation(
          {
            workspaceId: validated.workspaceId,
            inviterId: actorUserId,
            inviteeId: invitee?.id ?? null,
            inviteeEmail: validated.email,
            role: validated.role,
            expiresAt,
          },
          tx,
        );

        // In-app notification only when the email already has an account; an unregistered
        // invitee sees the invitation in their received list after signing up.
        let notification: NotificationRecordWithActor | null = null;
        if (invitee) {
          notification = await this.notifService.createNotification(tx, {
            eventType: NotificationEventType.WORKSPACE_INVITATION_RECEIVED,
            recipientId: invitee.id,
            actorId: actorUserId,
            workspaceId: validated.workspaceId,
            data: {
              invitationId: rawInvitation.id,
              workspaceName: rawInvitation.workspace.name,
              role: validated.role,
            },
          });
        }

        return { invitation: toWorkspaceInvitationDTO(rawInvitation), notification };
      });
    } catch (error) {
      // Concurrency guard: Catch database-level partial unique constraint race (P2002)
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictError(
          "A pending invitation already exists for this user in this workspace",
        );
      }
      throw error;
    }

    // 7. Post-commit, outside the P2002 error mapping: push the persisted notification to the
    //    invitee's personal room (RT-02)
    if (created.notification) {
      this.notificationEmitter.emitNotificationsCreated([created.notification]);
    }

    // 8. Post-commit email to the invited address, registered or not, so the outcome stays the
    //    same for both (anti-enumeration). Not awaited: the response never waits for SMTP, and
    //    a failed delivery is only logged (the invitation is already saved and listed in-app).
    void invitationMailer.invitationCreated({
      invitationId: created.invitation.id,
      workspaceId: created.invitation.workspaceId,
      inviteeEmail: validated.email,
      inviterName: created.invitation.inviter.name,
      inviterEmail: created.invitation.inviter.email,
      workspaceName: created.invitation.workspaceName,
      role: created.invitation.role,
      expiresAt: created.invitation.expiresAt,
    });

    return created.invitation;
  }

  /**
   * 2. List received invitations
   *
   * Business Rules:
   * - Scoped strictly to the authenticated recipient (inviteeId).
   * - Supports optional status filter and limit/offset pagination.
   */
  async listReceivedInvitations(
    inviteeId: string,
    validatedQuery: ListReceivedInvitationsQueryInput,
  ): Promise<WorkspaceInvitationDTO[]> {
    // Match by the account's email so invitations sent before registration are included
    const recipient = await this.invitationRepo.findUserById(inviteeId);
    if (!recipient) {
      return [];
    }

    const records = await this.invitationRepo.listReceivedInvitations(
      recipient.email,
      {
        status: validatedQuery.status,
        limit: validatedQuery.limit,
        offset: validatedQuery.offset,
      },
    );

    return toWorkspaceInvitationListDTO(records);
  }

  /**
   * 3. List workspace invitations
   *
   * Business Rules:
   * - Only workspace OWNER or ADMIN can view workspace invitations.
   * - Returns 404 for non-members (tenant isolation).
   * - Supports optional status filter and limit/offset pagination.
   */
  async listWorkspaceInvitations(
    actorUserId: string,
    workspaceId: string,
    validatedQuery: ListWorkspaceInvitationsQueryInput,
  ): Promise<WorkspaceInvitationDTO[]> {
    // Verify requesting actor has OWNER or ADMIN role in workspace
    const actorMembership = await this.invitationRepo.findWorkspaceMembership(
      workspaceId,
      actorUserId,
    );

    if (!actorMembership) {
      throw new NotFoundError("Workspace not found");
    }

    if (
      actorMembership.role !== WorkspaceRole.OWNER &&
      actorMembership.role !== WorkspaceRole.ADMIN
    ) {
      throw new ForbiddenError(
        "Only workspace OWNER or ADMIN can view workspace invitations",
      );
    }

    const records = await this.invitationRepo.listWorkspaceInvitations(
      workspaceId,
      {
        status: validatedQuery.status,
        limit: validatedQuery.limit,
        offset: validatedQuery.offset,
      },
    );

    return toWorkspaceInvitationListDTO(records);
  }

  /**
   * 4. Accept or decline invitation
   *
   * Business Rules:
   * - Only the intended invitee can respond.
   * - Status checked before expiration to avoid misleading errors on finalized invitations.
   * - Invitation must be currently PENDING.
   * - If expired, marks the invitation as EXPIRED conditionally and rejects the request.
   * - Competing actions return ConflictError if invitation is no longer PENDING.
   * - On ACCEPTED: atomically creates WorkspaceMembership and sets status to ACCEPTED in transaction.
   * - If membership already exists or membership creation fails, rolls back the acceptance transaction.
   * - On DECLINED: conditionally sets status to DECLINED.
   * - Never relies on notification read/unread state.
   */
  async respondToInvitation(
    actorUserId: string,
    invitationId: string,
    validated: RespondToInvitationInput,
  ): Promise<WorkspaceInvitationDTO> {

    const invitation = await this.invitationRepo.findById(invitationId);
    if (!invitation) {
      throw new NotFoundError("Invitation not found");
    }

    // Only the intended invitee can accept/decline: the authenticated account's (verified)
    // email must match the invited email, and any already-linked account must be the actor.
    const actor = await this.invitationRepo.findUserById(actorUserId);
    if (
      !actor ||
      invitation.inviteeEmail !== actor.email ||
      (invitation.inviteeId !== null && invitation.inviteeId !== actorUserId)
    ) {
      throw new ForbiddenError(
        "You are not authorized to respond to this invitation",
      );
    }

    // 1. Check status first: if already finalized, produce descriptive status error
    if (invitation.status !== WorkspaceInvitationStatus.PENDING) {
      throw new BadRequestError(
        `Invitation is already ${invitation.status.toLowerCase()}`,
      );
    }

    // 2. Check expiration for pending invitation
    if (invitation.expiresAt.getTime() <= Date.now()) {
      const expiryResult = await this.invitationRepo.updateStatusIfPending(
        invitationId,
        WorkspaceInvitationStatus.EXPIRED,
      );

      if (expiryResult.count === 0) {
        throw new ConflictError(
          "Invitation has already been processed or is no longer pending",
        );
      }

      throw new BadRequestError("Invitation has expired");
    }

    if (validated.status === WorkspaceInvitationStatus.ACCEPTED) {
      // Atomic acceptance within a single database transaction
      const outcome = await this.db.$transaction(
        async (tx): Promise<WorkspaceInvitationDTO | typeof INVITATION_EXPIRED> => {
        // Step 1: Conditionally claim the invitation only if still PENDING and not expired
        const updateResult =
          await this.invitationRepo.updateStatusIfPendingAndNotExpired(
            invitationId,
            WorkspaceInvitationStatus.ACCEPTED,
            tx,
          );

        if (updateResult.count === 0) {
          const current = await this.invitationRepo.findById(invitationId, tx);
          if (
            current &&
            current.status === WorkspaceInvitationStatus.PENDING &&
            current.expiresAt.getTime() <= Date.now()
          ) {
            await this.invitationRepo.updateStatusIfPending(
              invitationId,
              WorkspaceInvitationStatus.EXPIRED,
              tx,
            );
            // Return instead of throwing so the EXPIRED update commits (DATA-06).
            // The claim above matched no row, so nothing else was written in this transaction.
            return INVITATION_EXPIRED;
          }

          throw new ConflictError(
            "Invitation has already been processed or is no longer pending",
          );
        }

        // Link the accepting account (no-op if the invitation was created for a registered user)
        await this.invitationRepo.linkInvitee(invitationId, actorUserId, tx);

        // Step 2: Check for existing membership within transaction
        const existingMembership =
          await this.invitationRepo.findWorkspaceMembership(
            invitation.workspaceId,
            actorUserId,
            tx,
          );

        if (existingMembership) {
          throw new ConflictError("User is already a member of this workspace");
        }

        // Step 3: Create membership with role from invitation
        try {
          await this.invitationRepo.createWorkspaceMembership(
            {
              workspaceId: invitation.workspaceId,
              userId: actorUserId,
              role: invitation.role,
            },
            tx,
          );
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2002"
          ) {
            throw new ConflictError(
              "User is already a member of this workspace",
            );
          }
          throw error;
        }

        // Step 4: Retrieve updated invitation for response DTO
        const updatedInvitation = await this.invitationRepo.findById(
          invitationId,
          tx,
        );

        if (!updatedInvitation) {
          throw new NotFoundError("Invitation not found");
        }

        return toWorkspaceInvitationDTO(updatedInvitation);
        },
      );

      // The transaction has committed the EXPIRED status; now report the expiry to the caller.
      if (outcome === INVITATION_EXPIRED) {
        throw new BadRequestError("Invitation has expired");
      }

      await activityRecorder.record({
        workspaceId: invitation.workspaceId,
        actorId: actorUserId,
        type: ActivityEventType.MEMBER_JOINED,
        subjectUserId: actorUserId,
        data: { role: invitation.role, invitedById: invitation.inviterId ?? null },
      });

      return outcome;
    }

    // DECLINED: conditionally update status only if still PENDING and not expired
    const updateResult =
      await this.invitationRepo.updateStatusIfPendingAndNotExpired(
        invitationId,
        WorkspaceInvitationStatus.DECLINED,
      );

    if (updateResult.count === 0) {
      const current = await this.invitationRepo.findById(invitationId);
      if (
        current &&
        current.status === WorkspaceInvitationStatus.PENDING &&
        current.expiresAt.getTime() <= Date.now()
      ) {
        await this.invitationRepo.updateStatusIfPending(
          invitationId,
          WorkspaceInvitationStatus.EXPIRED,
        );
        throw new BadRequestError("Invitation has expired");
      }

      throw new ConflictError(
        "Invitation has already been processed or is no longer pending",
      );
    }

    const updated = await this.invitationRepo.findById(invitationId);
    if (!updated) {
      throw new NotFoundError("Invitation not found");
    }

    return toWorkspaceInvitationDTO(updated);
  }

  /**
   * 5. Cancel invitation
   *
   * Business Rules:
   * - Only workspace OWNER or ADMIN can cancel an invitation.
   * - Status checked before expiration to avoid misleading errors on finalized invitations.
   * - Only pending invitations can be cancelled.
   * - If expired, conditionally marks the invitation as EXPIRED and rejects cancellation.
   * - Competing actions return ConflictError if invitation is no longer PENDING.
   * - Sets invitation status to CANCELLED.
   */
  async cancelInvitation(
    actorUserId: string,
    invitationId: string,
  ): Promise<WorkspaceInvitationDTO> {
    const invitation = await this.invitationRepo.findById(invitationId);
    if (!invitation) {
      throw new NotFoundError("Invitation not found");
    }

    // Check actor's permissions in the invitation's workspace (Tenant Isolation)
    const actorMembership = await this.invitationRepo.findWorkspaceMembership(
      invitation.workspaceId,
      actorUserId,
    );

    if (!actorMembership) {
      throw new NotFoundError("Workspace not found");
    }

    if (
      actorMembership.role !== WorkspaceRole.OWNER &&
      actorMembership.role !== WorkspaceRole.ADMIN
    ) {
      throw new ForbiddenError(
        "Only workspace OWNER or ADMIN can cancel invitations",
      );
    }

    // 1. Check status first: if already finalized, produce descriptive status error
    if (invitation.status !== WorkspaceInvitationStatus.PENDING) {
      throw new BadRequestError(
        `Only pending invitations can be cancelled. Current status is ${invitation.status.toLowerCase()}`,
      );
    }

    // 2. Check expiration for pending invitation
    if (invitation.expiresAt.getTime() <= Date.now()) {
      await this.invitationRepo.updateStatusIfPending(
        invitationId,
        WorkspaceInvitationStatus.EXPIRED,
      );
      throw new BadRequestError("Cannot cancel an expired invitation");
    }

    // 3. Conditionally update status only if still PENDING and not expired
    const updateResult =
      await this.invitationRepo.updateStatusIfPendingAndNotExpired(
        invitationId,
        WorkspaceInvitationStatus.CANCELLED,
      );

    if (updateResult.count === 0) {
      const current = await this.invitationRepo.findById(invitationId);
      if (
        current &&
        current.status === WorkspaceInvitationStatus.PENDING &&
        current.expiresAt.getTime() <= Date.now()
      ) {
        await this.invitationRepo.updateStatusIfPending(
          invitationId,
          WorkspaceInvitationStatus.EXPIRED,
        );
        throw new BadRequestError("Cannot cancel an expired invitation");
      }

      throw new ConflictError(
        "Invitation has already been processed or is no longer pending",
      );
    }

    const updated = await this.invitationRepo.findById(invitationId);
    if (!updated) {
      throw new NotFoundError("Invitation not found");
    }

    return toWorkspaceInvitationDTO(updated);
  }
}

export const workspaceInvitationService = new WorkspaceInvitationService();
