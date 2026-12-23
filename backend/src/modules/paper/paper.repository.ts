import { prisma } from "../../lib/prisma.js";
import type { PaperFormat, Prisma } from "../../generated/prisma/client.js";
import type { PaperAuthor, PaperSourceInput } from "./paper.validator.js";

export type PaperSourceRecord = PaperSourceInput & { id: string };

export interface PaperDetailsRecord {
  format: PaperFormat;
  authors: PaperAuthor[];
  keywords: string[];
  instructor: string;
  course: string;
  dueDate: string;
}

type Client = Prisma.TransactionClient | typeof prisma;

export class PaperRepository {
  /** null until something was changed. */
  async find(documentId: string, client: Client = prisma): Promise<PaperDetailsRecord | null> {
    const row = await client.paperDetails.findUnique({
      where: { documentId },
      select: {
        format: true,
        authors: true,
        keywords: true,
        instructor: true,
        course: true,
        dueDate: true,
      },
    });
    // Only ever written by save(), after the validator checked it
    return row && { ...row, authors: row.authors as unknown as PaperAuthor[] };
  }

  /**
   * Applies the changes, creating the row on the first one. Call it in a transaction that holds
   * the document lock, so two first changes cannot both create it.
   */
  async save(
    documentId: string,
    changes: Partial<PaperDetailsRecord>,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const { authors, ...rest } = changes;
    const data = {
      ...rest,
      ...(authors && { authors: authors as unknown as Prisma.InputJsonValue }),
    };
    await tx.paperDetails.upsert({
      where: { documentId },
      create: { documentId, ...data },
      update: data,
    });
  }

  /** In the order they were added. */
  async findSources(documentId: string, client: Client = prisma): Promise<PaperSourceRecord[]> {
    const rows = await client.paperSource.findMany({
      where: { documentId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, data: true },
    });
    // Only ever written by saveSource(), after the validator checked it
    return rows.map(({ id, data }) => ({ ...(data as unknown as PaperSourceInput), id }));
  }

  async saveSource(
    documentId: string,
    id: string,
    source: PaperSourceInput,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const data = source as unknown as Prisma.InputJsonValue;
    await tx.paperSource.upsert({
      where: { documentId_id: { documentId, id } },
      create: { documentId, id, data },
      update: { data },
    });
  }

  /** Adds new ones with a single query, in this order. */
  async addSources(
    documentId: string,
    sources: readonly PaperSourceRecord[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const now = Date.now();
    await tx.paperSource.createMany({
      data: sources.map(({ id, ...source }, index) => ({
        documentId,
        id,
        data: source as unknown as Prisma.InputJsonValue,
        // One after another, as findSources() sorts by it.
        createdAt: new Date(now + index),
      })),
    });
  }

  async deleteSource(documentId: string, id: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.paperSource.deleteMany({ where: { documentId, id } });
  }
}

export const paperRepository = new PaperRepository();
