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
import type {
  CreateVersionInput,
  RestoreVersionInput,
} from "./document-version.validator.js";
import type { ListVersionsOptions } from "./document-version.repository.js";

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

/**
 * Structurally compares two JSON-compatible values for deep equality.
 *
 * Invariants:
 * 1. Independent of object key insertion order ({ a: 1, b: 2 } === { b: 2, a: 1 }).
 * 2. Strict on array ordering ([1, 2] !== [2, 1]), preserving document block sequences.
 * 3. Does not rely on fragile JSON.stringify() byte comparisons.
 */
function isJsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;

  if (
    typeof a !== "object" ||
    a === null ||
    typeof b !== "object" ||
    b === null
  ) {
    return false;
  }

  if (Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }

  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!isJsonEqual(a[i], b[i])) return false;
    }
    return true;
  }

  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;

  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);

  if (keysA.length !== keysB.length) return false;

  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key)) {
      return false;
    }
    if (!isJsonEqual(objA[key], objB[key])) {
      return false;
    }
  }

  return true;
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
   *    - Reads the current server state from `DocumentContent`.
   *    - Compares current revision with client's `expectedRevision`.
   *    - Rejects stale client requests with HTTP 409 ConflictError.
   * 4. Duplicate Snapshot Policy:
   *    - Compares current content structurally with the latest historical version.
   *    - If identical, skips snapshot creation and returns existing version (isDuplicate: true).
   * 5. Persistence:
   *    - Delegates persistence and sequential versionNumber allocation to the repository.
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

    // 3. Read current authoritative content from PostgreSQL (pure read, no side-effect mutations)
    const currentContent =
      await documentContentRepository.findByDocumentId(documentId);

    if (!currentContent) {
      throw new NotFoundError("Document content not found");
    }

    // 4. Strict OCC validation: verify expectedRevision matches server state
    if (currentContent.revision !== input.expectedRevision) {
      throw new ConflictError(
        `Conflict: document content has been modified. Expected revision ${input.expectedRevision}, but current revision is ${currentContent.revision}. Please refresh and reapply.`,
      );
    }

    // 5. Best-effort duplicate snapshot optimization:
    // Suppresses sequential redundant snapshots without requiring expensive distributed locks.
    const latestVersion =
      await documentVersionRepository.findLatestByDocumentId(documentId);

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
    );

    if (result.status === "VERSION_NUMBER_CONFLICT") {
      throw new ConflictError(
        "Conflict: concurrent version creation conflict occurred. Please retry your request.",
      );
    }

    return {
      version: toDocumentVersionDTO(result.data),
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
   * Restores a document to a historical version snapshot with strict OCC.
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

    // 3. Delegate atomic restore transaction to repository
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

    if (result.status === "VERSION_NUMBER_CONFLICT") {
      throw new ConflictError(
        "Conflict: concurrent version creation collision occurred during restore. Please retry your request.",
      );
    }

    // 5. Transform database records into safe public DTOs
    return {
      version: toDocumentVersionDTO(result.data.version),
      content: toDocumentContentDTO(result.data.content),
    };
  }
}

export const documentVersionService = new DocumentVersionService();
