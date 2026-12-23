import { documentVersionRepository } from "./document-version.repository.js";
import { documentRepository } from "../documents/document.repository.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import { documentContentRepository } from "../document-content/document-content.repository.js";
import { NotFoundError, ForbiddenError,
  ConflictError,
} from "../../errors/app.error.js";
import {
  toDocumentContentDTO,
  type DocumentContentDTO,
} from "../document-content/document-content.dto.js";
import {
  toDocumentVersionDTO,
  toDocumentVersionSummaryListDTO,
  type DocumentVersionDTO,
  type DocumentVersionSummaryDTO,
} from "./document-version.dto.js";
import {
  MAX_SAVED_VERSIONS_PER_DOCUMENT,
  type CreateVersionInput,
  type RestoreVersionInput,
} from "./document-version.validator.js";
import type {
  DeletedVersion,
  ListVersionsOptions,
  ReplaceAutoVersionResult,
} from "./document-version.repository.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";
import { prdRepository } from "../prd/prd.repository.js";
import { isJsonEqual } from "../../lib/json-equal.js";
import { activityRecorder } from "../activity/activity.recorder.js";
import { ActivityEventType } from "../../generated/prisma/client.js";

/** Name of the automatic version kept when editing resumes after a pause. */
export const AUTO_VERSION_NAME = "Before last editing session";

/** Refusal when every version the document keeps was named by a person (see the repository). */
export const VERSION_LIMIT_MESSAGE = `This document already keeps ${MAX_SAVED_VERSIONS_PER_DOCUMENT} named versions, the most it can keep. Named versions are never removed automatically.`;

/**
 * Result contract returned by createVersion in the service layer.
 * Allows the controller to distinguish between a newly minted version (HTTP 201)
 * and an existing identical snapshot returned idempotently (HTTP 200).
 */
export interface CreateVersionResultDTO {
  version: DocumentVersionDTO;
  isDuplicate: boolean;
}

/**
 * Result contract returned by restoreVersion in the service layer.
 * Returns both the newly minted restore history snapshot and the updated content state.
 */
export interface RestoreVersionResultDTO {
  version: DocumentVersionDTO;
  content: DocumentContentDTO;
}

export class DocumentVersionService {
  /**
   * Helper to retrieve the document's containing workspace ID.
   * Membership-scoped lookup (SEC-08): a nonexistent document and a document in a
   * workspace the actor does not belong to both yield the same 404 "Document not found".
   */
  private async getDocumentWorkspaceId(
    documentId: string,
    actorUserId: string,
  ): Promise<string> {
    const document = await documentRepository.findByIdForMember(documentId, actorUserId);
    if (!document) {
      throw new NotFoundError("Document not found");
    }

    return document.workspaceId;
  }

  /**
   * Creates an explicit historical version snapshot of the current document content.
   *
   * Business & Security Rules:
   * 1. Resolves containing workspace and calls `documentAccessService.resolveDocumentAccess`:
   *    - Verifies actor's workspace membership (anti-enumeration 404).
   *    - Verifies document exists in the specified workspace (404).
   * 2. Permission check: Asserts that the actor has edit permission (`canEdit`).
   *    - Rejects VIEWER and COMMENTER roles with HTTP 403 ForbiddenError.
   * 3. Authoritative State & Concurrency Check (OCC):
   *    - Saves the live editing session first (if one is open), so the version includes the
   *      last few seconds of real-time edits.
   *    - Reads the current server state from `DocumentContent`.
   *    - If the client sent `expectedRevision`, a different current revision is a 409.
   * 4. Duplicate Snapshot Policy:
   *    - Compares current content structurally with the latest MANUAL/RESTORE version (the
   *      automatic version is ignored: it is replaced on the next pause, so it does not count
   *      as saved).
   *    - If identical, skips snapshot creation and returns existing version (isDuplicate: true).
   * 5. Persistence:
   *    - Delegates persistence and sequential versionNumber allocation to the repository,
   *      with kind MANUAL and the optional `name`.
   *    - Translates VERSION_NUMBER_CONFLICT into HTTP 409 ConflictError.
   */
  async createVersion(
    documentId: string,
    actorUserId: string,
    input: CreateVersionInput,
  ): Promise<CreateVersionResultDTO> {
    const workspaceId = await this.getDocumentWorkspaceId(documentId, actorUserId);

    // 1. Unified Access Resolution (verifies workspace membership & document existence)
    const access = await documentAccessService.resolveDocumentAccess(
      workspaceId,
      documentId,
      actorUserId,
    );

    // 2. Permission check: actor must have edit capabilities
    if (!access.canEdit) {
      throw new ForbiddenError(
        "You do not have permission to create a version for this document",
      );
    }

    // 3. Save unsaved real-time edits first (no-op without a live session; never throws)
    await collaborationHooks.flushDocument(documentId);

    // 3b. Read current authoritative content from PostgreSQL (pure read, no side-effect mutations)
    const currentContent =
      await documentContentRepository.findByDocumentId(documentId);

    if (!currentContent) {
      throw new NotFoundError("Document content not found");
    }

    // 4. Optional OCC validation: verify expectedRevision matches server state
    if (
      input.expectedRevision !== undefined &&
      currentContent.revision !== input.expectedRevision
    ) {
      throw new ConflictError(
        `Conflict: document content has been modified. Expected revision ${input.expectedRevision}, but current revision is ${currentContent.revision}. Please refresh and reapply.`,
      );
    }

    // 5. Best-effort duplicate snapshot optimization:
    // Suppresses sequential redundant snapshots without requiring expensive distributed locks.
    const latestVersion = await documentVersionRepository.findLatestByDocumentId(
      documentId,
      { excludeAuto: true },
    );

    if (
      latestVersion &&
      isJsonEqual(currentContent.content, latestVersion.content)
    ) {
      return {
        version: toDocumentVersionDTO(latestVersion),
        isDuplicate: true,
      };
    }

    // 6. Persist new immutable historical version via repository
    const result = await documentVersionRepository.createVersion(
      documentId,
      currentContent.content,
      actorUserId,
      { kind: "MANUAL", name: input.name ?? null },
    );

    if (result.status === "NOT_FOUND") {
      throw new NotFoundError("Document not found");
    }

    if (result.status === "LIMIT_REACHED") {
      throw new ConflictError(VERSION_LIMIT_MESSAGE);
    }

    if (result.status === "VERSION_NUMBER_CONFLICT") {
      throw new ConflictError(
        "Conflict: concurrent version creation conflict occurred. Please retry your request.",
      );
    }

    const version = toDocumentVersionDTO(result.data);

    await activityRecorder.record({
      workspaceId,
      actorId: actorUserId,
      type: ActivityEventType.VERSION_SAVED,
      documentId,
      data: { versionNumber: version.versionNumber, versionName: version.name ?? null },
    });

    return {
      version,
      isDuplicate: false,
    };
  }

  /**
   * Retrieves historical version metadata summaries for a document.
   *
   * Business & Security Rules:
   * 1. Resolves containing workspace and calls `documentAccessService.resolveDocumentAccess`:
   *    - Verifies actor's workspace membership (anti-enumeration 404).
   *    - Verifies document exists in the specified workspace (404).
   * 2. Permission check: user must have view permission (`canRead`).
   * 3. Returns lightweight summary DTOs omitting full JSON content.
   */
  async listVersions(
    documentId: string,
    actorUserId: string,
    options: ListVersionsOptions = {},
  ): Promise<DocumentVersionSummaryDTO[]> {
    const workspaceId = await this.getDocumentWorkspaceId(documentId, actorUserId);

    const access = await documentAccessService.resolveDocumentAccess(
      workspaceId,
      documentId,
      actorUserId,
    );

    if (!access.canRead) {
      throw new ForbiddenError(
        "You do not have permission to view this document",
      );
    }

    const records = await documentVersionRepository.listVersions(
      documentId,
      options,
    );

    return toDocumentVersionSummaryListDTO(records);
  }

  /**
   * Retrieves a specific historical version including its full content JSON.
   *
   * Business & Security Rules:
   * 1. Resolves containing workspace and verifies document access (`canRead`).
   * 2. Fetches the specific version using the scoped compound key (documentId, versionNumber).
   * 3. Throws HTTP 404 NotFoundError if the version does not exist.
   * 4. Returns complete DocumentVersionDTO with point-in-time content.
   */
  async getVersionByNumber(
    documentId: string,
    versionNumber: number,
    actorUserId: string,
  ): Promise<DocumentVersionDTO> {
    const workspaceId = await this.getDocumentWorkspaceId(documentId, actorUserId);

    const access = await documentAccessService.resolveDocumentAccess(
      workspaceId,
      documentId,
      actorUserId,
    );

    if (!access.canRead) {
      throw new ForbiddenError(
        "You do not have permission to view this document",
      );
    }

    const record = await documentVersionRepository.findByVersionNumber(
      documentId,
      versionNumber,
    );

    if (!record) {
      throw new NotFoundError("Version not found");
    }

    return toDocumentVersionDTO(record);
  }

  /**
   * Restores a document to a historical version snapshot (OCC when `expectedRevision` is sent).
   * The live session is saved first; the content it replaces is kept as the automatic version
   * and the restore snapshot is named "Restored from version N" (see the repository).
   *
   * Business & Security Rules:
   * 1. Resolves containing workspace and calls `documentAccessService.resolveDocumentAccess`:
   *    - Verifies actor's workspace membership (anti-enumeration 404).
   *    - Verifies document exists in the specified workspace (404).
   * 2. Permission check: Asserts that the actor has edit permission (`canEdit`).
   *    - Rejects VIEWER and COMMENTER roles with HTTP 403 ForbiddenError.
   * 3. Delegates the atomic multi-table restore transaction to the repository.
   * 4. Maps discriminated repository outcomes into clean domain errors:
   *    - VERSION_NOT_FOUND -> 404 NotFoundError
   *    - CONTENT_NOT_FOUND -> 404 NotFoundError
   *    - CONTENT_CONFLICT -> 409 ConflictError (with expected vs current revision)
   *    - VERSION_NUMBER_CONFLICT -> 409 ConflictError
   * 5. Returns public DTOs for both the new restore version and the updated content.
   */
  async restoreVersion(
    documentId: string,
    versionNumber: number,
    actorUserId: string,
    input: RestoreVersionInput,
  ): Promise<RestoreVersionResultDTO> {
    const workspaceId = await this.getDocumentWorkspaceId(documentId, actorUserId);

    // 1. Unified Access Resolution (verifies workspace membership & document existence)
    const access = await documentAccessService.resolveDocumentAccess(
      workspaceId,
      documentId,
      actorUserId,
    );

    // 2. Permission check: actor must have edit capabilities
    if (!access.canEdit) {
      throw new ForbiddenError(
        "You do not have permission to restore this document",
      );
    }

    // 3. Save unsaved real-time edits first, so the content being replaced (kept as the
    //    automatic version by the repository) includes them
    await collaborationHooks.flushDocument(documentId);

    // 3b. Delegate atomic restore transaction to repository
    const result = await documentVersionRepository.restoreVersion(
      documentId,
      versionNumber,
      input.expectedRevision,
      actorUserId,
    );

    // 4. Map discriminated outcomes to domain errors
    if (result.status === "VERSION_NOT_FOUND") {
      throw new NotFoundError("Version not found");
    }

    if (result.status === "CONTENT_NOT_FOUND") {
      throw new NotFoundError("Document content not found");
    }

    if (result.status === "CONTENT_CONFLICT") {
      throw new ConflictError(
        `Conflict: document content has been modified by another session. Expected revision ${input.expectedRevision}, but current revision is ${result.currentRevision}. Please refresh and reapply your changes.`,
      );
    }

    if (result.status === "LIMIT_REACHED") {
      throw new ConflictError(VERSION_LIMIT_MESSAGE);
    }

    if (result.status === "VERSION_NUMBER_CONFLICT") {
      throw new ConflictError(
        "Conflict: concurrent version creation collision occurred during restore. Please retry your request.",
      );
    }

    // 5. Post-commit: editors in the live session discard their state and rejoin, so the
    //    restored content is what everyone edits next (unsaved live edits are discarded)
    collaborationHooks.documentContentReset(documentId);

    // 6. Transform database records into safe public DTOs
    const restored = {
      version: toDocumentVersionDTO(result.data.version),
      content: toDocumentContentDTO(result.data.content),
    };

    await activityRecorder.record({
      workspaceId,
      actorId: actorUserId,
      type: ActivityEventType.VERSION_RESTORED,
      documentId,
      data: { restoredFromVersion: versionNumber, versionNumber: restored.version.versionNumber },
    });

    return restored;
  }

  /**
   * Permanently deletes one version of a document.
   *
   * Business & Security Rules:
   * 1. Membership-scoped document lookup (SEC-08: 404 for non-members).
   * 2. Only workspace OWNERs and ADMINs (`canManageAccess`) may delete: a version may be
   *    someone else's named milestone, and deleting cannot be undone. Everyone else: 403.
   * 3. 409 for the approved version of a PRD, while the approval stands.
   * 4. 404 "Version not found" when the version does not exist (or was deleted meanwhile).
   * 5. Records VERSION_DELETED in the activity feed, with the number and name it had.
   * The live document is not touched; a restore that already read the version is unaffected.
   */
  async deleteVersion(
    documentId: string,
    versionNumber: number,
    actorUserId: string,
  ): Promise<DeletedVersion> {
    const workspaceId = await this.getDocumentWorkspaceId(documentId, actorUserId);

    const access = await documentAccessService.resolveDocumentAccess(
      workspaceId,
      documentId,
      actorUserId,
    );

    if (!access.canManageAccess) {
      throw new ForbiddenError("Only workspace owners and admins can delete versions");
    }

    // What was approved stays readable for as long as the approval stands
    if ((await prdRepository.findApprovedVersionNumber(documentId)) === versionNumber) {
      throw new ConflictError(
        "This is the approved version of the PRD. Remove the approval before deleting it.",
      );
    }

    const deleted = await documentVersionRepository.deleteVersion(documentId, versionNumber);
    if (!deleted) {
      throw new NotFoundError("Version not found");
    }

    await activityRecorder.record({
      workspaceId,
      actorId: actorUserId,
      type: ActivityEventType.VERSION_DELETED,
      documentId,
      data: { versionNumber: deleted.versionNumber, versionName: deleted.name },
    });

    return deleted;
  }

  /**
   * Keeps `content` as the document's automatic version ("Before last editing session"),
   * replacing the previous one. Called by the collaboration session when someone edits after a
   * long pause, with the content as it was before that edit. Internal: no actor, no access
   * check (the caller is the server). Empty content, or content equal to the latest version,
   * writes nothing.
   */
  async createAutoVersion(
    documentId: string,
    content: unknown,
  ): Promise<ReplaceAutoVersionResult["status"]> {
    const result = await documentVersionRepository.replaceAutoVersion(
      documentId,
      content,
      AUTO_VERSION_NAME,
    );
    return result.status;
  }
}

export const documentVersionService = new DocumentVersionService();
