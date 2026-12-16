import { recentDocumentRepository } from "./recent-document.repository.js";
import { toRecentDocumentDTO, type RecentDocumentDTO } from "./recent-document.dto.js";
import { logger } from "../../lib/logger.js";

export class RecentDocumentService {
  /**
   * Records that the user opened a document. Call only after the user's read access has been
   * checked. Best-effort: never rejects, so callers can fire and forget without delaying the
   * read (a failure, e.g. the document deleted meanwhile, is logged and ignored).
   */
  async recordOpen(userId: string, documentId: string): Promise<void> {
    try {
      await recentDocumentRepository.recordOpen(userId, documentId);
    } catch (err) {
      logger.warn({ err, userId, documentId }, "Failed to record a recent document visit");
    }
  }

  async listRecent(userId: string, limit: number): Promise<RecentDocumentDTO[]> {
    const records = await recentDocumentRepository.findRecent(userId, limit);
    return records.map(toRecentDocumentDTO);
  }
}

export const recentDocumentService = new RecentDocumentService();
