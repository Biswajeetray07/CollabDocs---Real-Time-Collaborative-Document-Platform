import { prisma } from "../../lib/prisma.js";
import { isJsonEqual } from "../../lib/json-equal.js";
import {
  ActivityEventType,
  NotificationEventType,
  type Document,
  type Prisma,
} from "../../generated/prisma/client.js";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../errors/app.error.js";
import { activityRecorder } from "../activity/activity.recorder.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";
import {
  documentAccessService,
  type ResolvedDocumentAccess,
} from "../document-access/document-access.service.js";
import { documentContentRepository } from "../document-content/document-content.repository.js";
import { documentVersionRepository } from "../document-versions/document-version.repository.js";
import { VERSION_LIMIT_MESSAGE } from "../document-versions/document-version.service.js";
import { documentRepository } from "../documents/document.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import type { NotificationRecordWithActor } from "../notifications/notification.repository.js";
import { notificationService } from "../notifications/notification.service.js";
import { notificationSocketEmitter } from "../notifications/notification.socket-emitter.js";
import { toPrdDetailsDTO, type PrdDetailsDTO } from "./prd.dto.js";
import {
  prdRepository,
  type PrdDetailsChanges,
  type PrdDetailsRecord,
} from "./prd.repository.js";
import type { UpdatePrdInput } from "./prd.validator.js";

/** Name of the version saved when a PRD is approved. Named, so it is never removed by itself. */
export const APPROVED_VERSION_NAME = "Approved";

const NOT_REQUESTED = { reviewRequestedAt: null, reviewRequestedById: null } as const;
const NOT_APPROVED = {
  approvedAt: null,
  approvedById: null,
  approvedVersionNumber: null,
  approvedRevision: null,
} as const;

/** The text (editor JSON) without the status of its requirements. */
function withoutProgress(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutProgress);
  if (typeof value !== "object" || value === null) return value;
  const node = value as Record<string, unknown>;
  const copy = { ...node };
  if (node.content) copy.content = withoutProgress(node.content);
  if (node.type === "requirement") {
    copy.attrs = { ...(node.attrs as Record<string, unknown> | undefined), status: null };
  }
  return copy;
}

/**
 * A PRD's owner, target date, review request and approval.
 *
 * - Everyone who can open the PRD sees them; editors change the owner and target date, and ask
 *   for a review.
 * - Only workspace owners and admins approve or remove an approval: editors (and the AI for
 *   them) write PRDs, so someone else signs off.
 * - Editing an approved PRD stays possible. The approval then says "edited since", worked out by
 *   comparing the text with the approved version, until it is approved again.
 */
export class PrdService {
  async getDetails(workspaceId: string, documentId: string, userId: string): Promise<PrdDetailsDTO> {
    const { document } = await this.getPrd(workspaceId, documentId, userId);
    return this.toDTO(document, await prdRepository.find(documentId));
  }

  /** Changes the owner or the target date (editors). */
  async updateDetails(
    workspaceId: string,
    documentId: string,
    userId: string,
    input: UpdatePrdInput,
  ): Promise<PrdDetailsDTO> {
    const { document, access } = await this.getPrd(workspaceId, documentId, userId);
    this.assertCanEdit(access);

    if (input.ownerId) {
      const member = await membershipRepository.findMembership(workspaceId, input.ownerId);
      if (!member) {
        throw new BadRequestError("The owner must be a member of this workspace");
      }
    }

    const changes: PrdDetailsChanges = {};
    if (input.ownerId !== undefined) changes.ownerId = input.ownerId;
    if (input.targetDate !== undefined) {
      changes.targetDate = input.targetDate ? new Date(`${input.targetDate}T00:00:00.000Z`) : null;
    }
    return this.change(document, async (tx) => ({
      record: await prdRepository.save(document, changes, tx),
    }));
  }

  /**
   * Asks the workspace's owners and admins to approve it (editors). An approved PRD can be sent
   * again once it was edited; its approval stands meanwhile. Asking twice notifies nobody again.
   */
  async requestReview(
    workspaceId: string,
    documentId: string,
    userId: string,
  ): Promise<PrdDetailsDTO> {
    const { document, access } = await this.getPrd(workspaceId, documentId, userId);
    this.assertCanEdit(access);

    await collaborationHooks.flushDocument(documentId);
    const before = await prdRepository.find(documentId);
    if (before?.approvedAt && !(await this.isEditedSince(before))) {
      throw new ConflictError("This PRD is approved and has not changed since");
    }

    return this.change(document, async (tx) => {
      const current = await prdRepository.find(documentId, tx);
      if (current?.reviewRequestedAt) return { record: current };
      const record = await prdRepository.save(
        document,
        { reviewRequestedAt: new Date(), reviewRequestedById: userId },
        tx,
      );
      const notifications = await this.notify(tx, document, userId, {
        eventType: NotificationEventType.PRD_REVIEW_REQUESTED,
        recipientIds: await prdRepository.findApproverIds(workspaceId, tx),
      });
      return { record, notifications };
    });
  }

  /** Takes the review request back (editors). */
  async withdrawReview(
    workspaceId: string,
    documentId: string,
    userId: string,
  ): Promise<PrdDetailsDTO> {
    const { document, access } = await this.getPrd(workspaceId, documentId, userId);
    this.assertCanEdit(access);
    return this.change(document, async (tx) => ({
      record: await prdRepository.save(document, NOT_REQUESTED, tx),
    }));
  }

  /**
   * Approves the text as it is now (workspace owners and admins): live edits are saved first,
   * the text is kept as a version named "Approved", and the PRD's owner is notified. Approving
   * an approved PRD that has not changed does nothing.
   */
  async approve(workspaceId: string, documentId: string, userId: string): Promise<PrdDetailsDTO> {
    const { document, access } = await this.getPrd(workspaceId, documentId, userId);
    this.assertCanApprove(access);

    await collaborationHooks.flushDocument(documentId);
    const before = await prdRepository.find(documentId);
    if (before?.approvedAt && !before.reviewRequestedAt && !(await this.isEditedSince(before))) {
      return this.toDTO(document, before);
    }

    const content = await documentContentRepository.findByDocumentId(documentId);
    if (!content) {
      throw new NotFoundError("Document content not found");
    }
    const version = await documentVersionRepository.createVersion(
      documentId,
      content.content,
      userId,
      { kind: "MANUAL", name: APPROVED_VERSION_NAME },
    );
    if (version.status === "NOT_FOUND") {
      throw new NotFoundError("Document not found");
    }
    if (version.status === "LIMIT_REACHED") {
      throw new ConflictError(VERSION_LIMIT_MESSAGE);
    }
    if (version.status === "VERSION_NUMBER_CONFLICT") {
      throw new ConflictError("Another version was being saved. Please try again.");
    }
    const { versionNumber } = version.data;

    const details = await this.change(document, async (tx) => {
      const record = await prdRepository.save(
        document,
        {
          ...NOT_REQUESTED,
          approvedAt: new Date(),
          approvedById: userId,
          approvedVersionNumber: versionNumber,
          approvedRevision: content.revision,
        },
        tx,
      );
      // Someone who left the workspace since hears nothing more about it
      const owner =
        record.ownerId &&
        (await membershipRepository.findMembership(workspaceId, record.ownerId, tx));
      const notifications = await this.notify(tx, document, userId, {
        eventType: NotificationEventType.PRD_APPROVED,
        recipientIds: owner ? [owner.userId] : [],
      });
      return { record, notifications };
    });

    await activityRecorder.record({
      workspaceId,
      actorId: userId,
      type: ActivityEventType.VERSION_SAVED,
      documentId,
      data: { versionNumber, versionName: APPROVED_VERSION_NAME },
    });
    return details;
  }

  /** Takes the approval away (workspace owners and admins). The approved version stays saved. */
  async removeApproval(
    workspaceId: string,
    documentId: string,
    userId: string,
  ): Promise<PrdDetailsDTO> {
    const { document, access } = await this.getPrd(workspaceId, documentId, userId);
    this.assertCanApprove(access);
    return this.change(document, async (tx) => ({
      record: await prdRepository.save(document, NOT_APPROVED, tx),
    }));
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  /** The PRD and what the user may do with it: 404 when they cannot see it, 400 for other types. */
  private async getPrd(
    workspaceId: string,
    documentId: string,
    userId: string,
  ): Promise<{ document: Document; access: ResolvedDocumentAccess }> {
    const access = await documentAccessService.resolveDocumentAccess(
      workspaceId,
      documentId,
      userId,
    );
    const document = await documentRepository.findById(workspaceId, documentId);
    if (!document) {
      throw new NotFoundError("Document not found");
    }
    if (document.type !== "PRD") {
      throw new BadRequestError("This document is not a PRD");
    }
    return { document, access };
  }

  private assertCanEdit(access: ResolvedDocumentAccess): void {
    if (!access.canEdit) {
      throw new ForbiddenError("You do not have permission to edit this PRD");
    }
  }

  private assertCanApprove(access: ResolvedDocumentAccess): void {
    if (!access.canManageAccess) {
      throw new ForbiddenError("Only workspace owners and admins can approve a PRD");
    }
  }

  /**
   * Runs a change in one transaction holding the document lock, then (after the commit) sends
   * its notifications and tells everyone who has the PRD open.
   */
  private async change(
    document: Document,
    write: (
      tx: Prisma.TransactionClient,
    ) => Promise<{ record: PrdDetailsRecord; notifications?: NotificationRecordWithActor[] }>,
  ): Promise<PrdDetailsDTO> {
    const { record, notifications = [] } = await prisma.$transaction(
      async (tx) => {
        if (!(await documentRepository.lockForContentWrite(document.id, tx))) {
          throw new NotFoundError("Document not found");
        }
        return write(tx);
      },
      { maxWait: 10000, timeout: 10000 },
    );

    notificationSocketEmitter.emitNotificationsCreated(notifications);
    collaborationHooks.prdChanged(document.id);
    return this.toDTO(document, record);
  }

  /** One notification per recipient, except the person who did it. */
  private async notify(
    tx: Prisma.TransactionClient,
    document: Document,
    actorId: string,
    event: {
      eventType: "PRD_REVIEW_REQUESTED" | "PRD_APPROVED";
      recipientIds: string[];
    },
  ): Promise<NotificationRecordWithActor[]> {
    const recipientIds = event.recipientIds.filter((id) => id !== actorId);
    if (recipientIds.length === 0) return [];
    const data = await prdRepository.findNames(document.id, tx);
    return notificationService.createNotifications(
      tx,
      recipientIds.map((recipientId) => ({
        eventType: event.eventType,
        recipientId,
        actorId,
        workspaceId: document.workspaceId,
        documentId: document.id,
        data,
      })),
    );
  }

  /**
   * The text differs from the approved version. An edit that was undone does not count, nor does
   * the progress of requirements: work on them starts once they are approved.
   */
  private async isEditedSince(record: PrdDetailsRecord): Promise<boolean> {
    if (record.approvedVersionNumber === null) return false;
    // The usual case, without loading either text: nothing was written since
    const revision = await prdRepository.findContentRevision(record.documentId);
    if (revision === record.approvedRevision) return false;

    const [content, version] = await Promise.all([
      documentContentRepository.findByDocumentId(record.documentId),
      documentVersionRepository.findByVersionNumber(
        record.documentId,
        record.approvedVersionNumber,
      ),
    ]);
    if (
      !content ||
      !version ||
      !isJsonEqual(withoutProgress(content.content), withoutProgress(version.content))
    ) {
      return true;
    }
    await prdRepository.confirmApprovedRevision(record, content.revision);
    return false;
  }

  private async toDTO(
    document: Document,
    record: PrdDetailsRecord | null,
  ): Promise<PrdDetailsDTO> {
    const ownerId = record ? record.ownerId : document.createdById;
    const [membership, editedSince] = await Promise.all([
      ownerId ? membershipRepository.findMembership(document.workspaceId, ownerId) : null,
      record ? this.isEditedSince(record) : false,
    ]);
    return toPrdDetailsDTO(record, membership?.user ?? null, editedSince);
  }
}

export const prdService = new PrdService();
