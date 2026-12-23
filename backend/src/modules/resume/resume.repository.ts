import { prisma } from "../../lib/prisma.js";
import type { Prisma, ResumeDesign, ResumePaperSize } from "../../generated/prisma/client.js";
import type { ResumeStyle } from "./resume.validator.js";

export interface ResumeDetailsRecord {
  fullName: string;
  headline: string;
  email: string;
  phone: string;
  city: string;
  links: string[];
  design: ResumeDesign;
  style: ResumeStyle;
  paperSize: ResumePaperSize;
}

type Client = Prisma.TransactionClient | typeof prisma;

export class ResumeRepository {
  /** null until something was changed. */
  async find(documentId: string, client: Client = prisma): Promise<ResumeDetailsRecord | null> {
    const row = await client.resumeDetails.findUnique({
      where: { documentId },
      select: {
        fullName: true,
        headline: true,
        email: true,
        phone: true,
        city: true,
        links: true,
        design: true,
        style: true,
        paperSize: true,
      },
    });
    // Only ever written by save(), after the validator checked it
    return row && { ...row, style: row.style as ResumeStyle };
  }

  /**
   * Applies the changes, creating the row on the first one. Call it in a transaction that holds
   * the document lock, so two first changes cannot both create it.
   */
  async save(
    documentId: string,
    changes: Partial<ResumeDetailsRecord>,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.resumeDetails.upsert({
      where: { documentId },
      create: { documentId, ...changes },
      update: changes,
    });
  }
}

export const resumeRepository = new ResumeRepository();
