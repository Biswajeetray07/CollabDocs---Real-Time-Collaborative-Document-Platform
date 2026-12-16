import { prisma } from "../../lib/prisma.js";
import type { DocumentContent, Prisma } from "../../generated/prisma/client.js";
import { documentRepository } from "../documents/document.repository.js";

/**
 * Discriminated result contract for concurrency-safe content updates.
 * Allows the service layer to cleanly distinguish between a successful update,
 * a missing content record (404), and a stale revision conflict (409).
 */
export type UpdateContentResult =
  | { status: "SUCCESS"; data: DocumentContent }
  | { status: "NOT_FOUND" }
  | { status: "CONFLICT"; currentRevision: number }
  /** The document is edited live (it has Yjs state): its content is written by the session. */
  | { status: "LIVE_DOCUMENT" };

export class DocumentContentRepository {
  /**
   * READ: Retrieves the current content record for a document.
   * Returns null if content has not yet been initialized.
   */
  async findByDocumentId(documentId: string): Promise<DocumentContent | null> {
    return prisma.documentContent.findUnique({
      where: { documentId },
    });
  }

  /**
   * LAZY INITIALIZATION: Idempotently retrieves existing content or initializes
   * a default content record (revision 1, empty JSON object `{}`) if not yet present.
   *
   * Single Lifecycle Strategy:
   * Content is lazily created on first read/access. This decouples document
   * metadata creation from content state and seamlessly supports pre-existing documents.
   */
  async getOrCreate(
    documentId: string,
    defaultContent: unknown = {},
  ): Promise<DocumentContent> {
    return prisma.documentContent.upsert({
      where: { documentId },
      create: {
        documentId,
        content: defaultContent as Prisma.InputJsonValue,
        revision: 1,
      },
      update: {},
    });
  }

  /**
   * UPDATE: Concurrency-safe atomic update using Optimistic Concurrency Control (OCC).
   *
   * Database Invariant:
   * 1. Matches only if `documentId === documentId` AND `revision === expectedRevision`.
   * 2. Atomically sets the new `content` and increments `revision` by 1 in a single query.
   * 3. If 0 rows matched, explicitly inspects the table to distinguish NOT_FOUND from CONFLICT.
   *
   * API-08: runs in one transaction that also advances the parent `Document.updatedAt`:
   * 1. Locks the document row FIRST (lockForContentWrite), matching document deletion's
   *    document → content lock order. A missing document returns NOT_FOUND before content is
   *    touched.
   * 2. The revision-guarded content update (unchanged OCC).
   * 3. Only on success, sets `Document.updatedAt` to the same `now` written to
   *    `DocumentContent.updatedAt`. CONFLICT and NOT_FOUND write nothing.
   */
  async updateWithRevision(
    documentId: string,
    expectedRevision: number,
    content: unknown,
  ): Promise<UpdateContentResult> {
    return prisma.$transaction(
      async (tx): Promise<UpdateContentResult> => {
        // 1. Lock the parent document before the content row
        const documentExists = await documentRepository.lockForContentWrite(documentId, tx);
        if (!documentExists) {
          return { status: "NOT_FOUND" };
        }

        // 2. Revision-guarded content update; one timestamp for content and document
        const now = new Date();
        //    Real-time collaboration: only while the document has no live Yjs state. Once it has
        //    one, a JSON write here would be overwritten by (or diverge from) the live session.
        const updatedRecords = await tx.documentContent.updateManyAndReturn({
          where: {
            documentId,
            revision: expectedRevision,
            yjsState: null,
          },
          data: {
            content: content as Prisma.InputJsonValue,
            revision: {
              increment: 1,
            },
            updatedAt: now,
          },
        });

        if (updatedRecords.length > 0) {
          // 3. The content changed: the document was modified at the same instant
          await tx.document.update({
            where: { id: documentId },
            data: { updatedAt: now },
          });
          return { status: "SUCCESS", data: updatedRecords[0] };
        }

        // Update matched 0 rows. Distinguish missing record, live document and stale revision.
        const current = await tx.documentContent.findUnique({
          where: { documentId },
          select: { revision: true },
        });

        if (!current) {
          return { status: "NOT_FOUND" };
        }

        const isLive =
          (await tx.documentContent.count({
            where: { documentId, yjsState: { not: null } },
          })) > 0;
        if (isLive) {
          return { status: "LIVE_DOCUMENT" };
        }

        return { status: "CONFLICT", currentRevision: current.revision };
      },
      { maxWait: 10000, timeout: 10000 },
    );
  }
}

export const documentContentRepository = new DocumentContentRepository();
