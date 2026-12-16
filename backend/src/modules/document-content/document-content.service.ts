import { documentContentRepository } from "./document-content.repository.js";
import { documentRepository } from "../documents/document.repository.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import { NotFoundError, ForbiddenError, ConflictError } from "../../errors/app.error.js";
import { toDocumentContentDTO, type DocumentContentDTO } from "./document-content.dto.js";
import type { UpdateDocumentContentInput } from "./document-content.validator.js";
import { recentDocumentService } from "../recent-documents/recent-document.service.js";

export class DocumentContentService {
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
   * Retrieves the current content of a document.
   *
   * Business & Security Rules:
   * 1. Resolves containing workspace and calls `documentAccessService.resolveDocumentAccess`:
   *    - Verifies actor's workspace membership (anti-enumeration 404).
   *    - Verifies document exists in the specified workspace (404).
   * 2. Asserts that the actor has view permission (`canRead`).
   * 3. Read-only (API-09): returns the stored content and never writes. Content is created
   *    together with the document; a missing row is a 404 "Document content not found",
   *    the same response as PUT content and version creation.
   */
  async getContent(
    documentId: string,
    actorUserId: string,
  ): Promise<DocumentContentDTO> {
    const workspaceId = await this.getDocumentWorkspaceId(documentId, actorUserId);

    // 1. Unified Access Resolution (verifies workspace membership & document existence)
    const access = await documentAccessService.resolveDocumentAccess(
      workspaceId,
      documentId,
      actorUserId,
    );

    // 2. Permission check: user must be authorized to view
    if (!access.canRead) {
      throw new ForbiddenError(
        "You do not have permission to view this document",
      );
    }

    // 3. Read-only retrieval (API-09): GET never creates or modifies content
    const contentRecord =
      await documentContentRepository.findByDocumentId(documentId);
    if (!contentRecord) {
      throw new NotFoundError("Document content not found");
    }

    // Recent documents (best-effort, not awaited: never delays or fails the read)
    void recentDocumentService.recordOpen(actorUserId, documentId);

    return toDocumentContentDTO(contentRecord);
  }

  /**
   * Updates document content with strict revision check (Optimistic Concurrency Control).
   *
   * Business & Security Rules:
   * 1. Resolves containing workspace and calls `documentAccessService.resolveDocumentAccess`:
   *    - Verifies actor's workspace membership and document existence.
   * 2. Asserts that the actor has edit permission (`canEdit`).
   *    - Rejects VIEWER and COMMENTER roles with HTTP 403 ForbiddenError.
   * 3. Passes expected revision to repository for atomic verification and increment.
   * 4. Converts stale revision conflicts into an explicit HTTP 409 ConflictError.
   */
  async updateContent(
    documentId: string,
    actorUserId: string,
    input: UpdateDocumentContentInput,
  ): Promise<DocumentContentDTO> {
    const workspaceId = await this.getDocumentWorkspaceId(documentId, actorUserId);

    // 1. Unified Access Resolution
    const access = await documentAccessService.resolveDocumentAccess(
      workspaceId,
      documentId,
      actorUserId,
    );

    // 2. Permission check: user must have edit capabilities
    if (!access.canEdit) {
      throw new ForbiddenError(
        "You do not have permission to edit this document",
      );
    }

    // 3. Atomically update with expected revision
    const result = await documentContentRepository.updateWithRevision(
      documentId,
      input.revision,
      input.content,
    );

    // 4. Handle update outcome
    if (result.status === "SUCCESS") {
      return toDocumentContentDTO(result.data);
    }

    if (result.status === "NOT_FOUND") {
      throw new NotFoundError("Document content not found");
    }

    if (result.status === "LIVE_DOCUMENT") {
      throw new ConflictError(
        "This document is edited in real time. Save changes through the live editing session.",
      );
    }

    // result.status === "CONFLICT"
    throw new ConflictError(
      `Conflict: document content has been modified by another session. Expected revision ${input.revision}, but current revision is ${result.currentRevision}. Please refresh and reapply your changes.`,
    );
  }
}

export const documentContentService = new DocumentContentService();
