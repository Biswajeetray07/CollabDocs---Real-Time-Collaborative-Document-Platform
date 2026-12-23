import { prisma } from "../../lib/prisma.js";
import type { Prisma } from "../../generated/prisma/client.js";

const PERSON_SELECT = { select: { id: true, name: true, email: true } } as const;

const PEOPLE_INCLUDE = {
  reviewRequestedBy: PERSON_SELECT,
  approvedBy: PERSON_SELECT,
} as const;

/** A PRD's details, with who asked for the review and who approved it. */
export type PrdDetailsRecord = Prisma.PrdDetailsGetPayload<{ include: typeof PEOPLE_INCLUDE }>;

export interface PrdDetailsChanges {
  ownerId?: string | null;
  targetDate?: Date | null;
  reviewRequestedAt?: Date | null;
  reviewRequestedById?: string | null;
  approvedAt?: Date | null;
  approvedById?: string | null;
  approvedVersionNumber?: number | null;
  approvedRevision?: number | null;
}

export class PrdRepository {
  /** null while nothing was ever set: a draft whose owner is the document's creator. */
  async find(
    documentId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<PrdDetailsRecord | null> {
    return client.prdDetails.findUnique({ where: { documentId }, include: PEOPLE_INCLUDE });
  }

  /**
   * Applies the changes, creating the row on the first one (its owner is then the document's
   * creator unless given). Call it in a transaction that holds the document lock, so two first
   * changes cannot both create it.
   */
  async save(
    document: { id: string; createdById: string },
    changes: PrdDetailsChanges,
    tx: Prisma.TransactionClient,
  ): Promise<PrdDetailsRecord> {
    return tx.prdDetails.upsert({
      where: { documentId: document.id },
      create: { documentId: document.id, ownerId: document.createdById, ...changes },
      update: changes,
      include: PEOPLE_INCLUDE,
    });
  }

  /** The content's current revision, without loading the content. */
  async findContentRevision(documentId: string): Promise<number | null> {
    const row = await prisma.documentContent.findUnique({
      where: { documentId },
      select: { revision: true },
    });
    return row?.revision ?? null;
  }

  /**
   * Remembers that the text at `revision` still is the approved one, so it is not compared
   * again. Does nothing if the approval changed meanwhile.
   */
  async confirmApprovedRevision(
    approval: Pick<PrdDetailsRecord, "documentId" | "approvedVersionNumber" | "approvedRevision">,
    revision: number,
  ): Promise<void> {
    const { documentId, approvedVersionNumber, approvedRevision } = approval;
    await prisma.prdDetails.updateMany({
      where: { documentId, approvedVersionNumber, approvedRevision },
      data: { approvedRevision: revision },
    });
  }

  /** The version this document's approval refers to; null when it is not an approved PRD. */
  async findApprovedVersionNumber(documentId: string): Promise<number | null> {
    const row = await prisma.prdDetails.findUnique({
      where: { documentId },
      select: { approvedVersionNumber: true },
    });
    return row?.approvedVersionNumber ?? null;
  }

  /** Workspace owners and admins: who may approve. */
  async findApproverIds(workspaceId: string, tx: Prisma.TransactionClient): Promise<string[]> {
    const rows = await tx.workspaceMembership.findMany({
      where: { workspaceId, role: { in: ["OWNER", "ADMIN"] } },
      select: { userId: true },
    });
    return rows.map((row) => row.userId);
  }

  /** Name snapshots for a notification. */
  async findNames(
    documentId: string,
    tx: Prisma.TransactionClient,
  ): Promise<{ documentTitle: string; workspaceName: string }> {
    const row = await tx.document.findUniqueOrThrow({
      where: { id: documentId },
      select: { name: true, workspace: { select: { name: true } } },
    });
    return { documentTitle: row.name, workspaceName: row.workspace.name };
  }
}

export const prdRepository = new PrdRepository();
