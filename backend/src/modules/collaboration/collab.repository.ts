import { prisma } from "../../lib/prisma.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { documentRepository } from "../documents/document.repository.js";

/** What a collaboration session is built from. */
export interface StoredDocumentState {
  workspaceId: string;
  revision: number;
  /** ProseMirror JSON snapshot. */
  content: unknown;
  /** Encoded Yjs document, or null if the document was never edited live (or was restored). */
  yjsState: Uint8Array | null;
  /** When the content was last written (starts the automatic-version idle clock). */
  updatedAt?: Date;
}

export type PersistStateResult =
  | { status: "SUCCESS"; revision: number }
  /** The document (or its content row) no longer exists. Nothing was written. */
  | { status: "NOT_FOUND" }
  /** The content changed outside the session (e.g. a version restore). Nothing was written. */
  | { status: "CONFLICT"; currentRevision: number };

export class CollaborationRepository {
  constructor(private readonly db: typeof prisma = prisma) {}

  /** Loads a document's stored state, or null if the document or its content row is missing. */
  async loadDocumentState(documentId: string): Promise<StoredDocumentState | null> {
    const row = await this.db.documentContent.findUnique({
      where: { documentId },
      select: {
        revision: true,
        content: true,
        yjsState: true,
        updatedAt: true,
        document: { select: { workspaceId: true } },
      },
    });
    if (!row) {
      return null;
    }
    return {
      workspaceId: row.document.workspaceId,
      revision: row.revision,
      content: row.content,
      yjsState: row.yjsState,
      updatedAt: row.updatedAt,
    };
  }

  /**
   * Writes a session's state: the Yjs document and its JSON snapshot, guarded by the revision
   * the session last loaded or wrote (optimistic concurrency, like PUT /content).
   *
   * Same transaction shape as DocumentContentRepository.updateWithRevision (API-08): the
   * document row is locked FIRST, so this locks document → content like deletion does, and a
   * deleted document is never resurrected (only an UPDATE is issued, never an upsert).
   * On success the revision is incremented and `Document.updatedAt` advances with the content.
   */
  async persistState(
    documentId: string,
    expectedRevision: number,
    yjsState: Uint8Array,
    content: unknown,
  ): Promise<PersistStateResult> {
    // Prisma's Bytes input is Uint8Array<ArrayBuffer>; a copy guarantees that backing type
    const state = new Uint8Array(yjsState);

    return this.db.$transaction(
      async (tx): Promise<PersistStateResult> => {
        const documentExists = await documentRepository.lockForContentWrite(documentId, tx);
        if (!documentExists) {
          return { status: "NOT_FOUND" };
        }

        const now = new Date();
        const updated = await tx.documentContent.updateManyAndReturn({
          where: { documentId, revision: expectedRevision },
          data: {
            content: content as Prisma.InputJsonValue,
            yjsState: state,
            revision: { increment: 1 },
            updatedAt: now,
          },
          select: { revision: true },
        });

        if (updated.length === 0) {
          const current = await tx.documentContent.findUnique({
            where: { documentId },
            select: { revision: true },
          });
          return current
            ? { status: "CONFLICT", currentRevision: current.revision }
            : { status: "NOT_FOUND" };
        }

        await tx.document.update({
          where: { id: documentId },
          data: { updatedAt: now },
        });

        return { status: "SUCCESS", revision: updated[0].revision };
      },
      { maxWait: 10000, timeout: 10000 },
    );
  }
}

export const collaborationRepository = new CollaborationRepository();
