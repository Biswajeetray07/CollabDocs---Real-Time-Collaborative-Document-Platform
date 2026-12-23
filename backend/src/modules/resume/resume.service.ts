import { prisma } from "../../lib/prisma.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../errors/app.error.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";
import {
  documentAccessService,
  type ResolvedDocumentAccess,
} from "../document-access/document-access.service.js";
import { documentRepository } from "../documents/document.repository.js";
import { resumeRepository, type ResumeDetailsRecord } from "./resume.repository.js";
import type { UpdateResumeInput } from "./resume.validator.js";

/** A resume nobody changed the details of yet (as in the database schema). */
const NEW_RESUME: ResumeDetailsRecord = {
  fullName: "",
  headline: "",
  email: "",
  phone: "",
  city: "",
  links: [],
  design: "CLASSIC",
  style: {},
  paperSize: "A4",
};

/**
 * A resume's name, contact details and design. Everyone who can open the resume sees them;
 * everyone who can edit it changes them.
 */
export class ResumeService {
  async getDetails(
    workspaceId: string,
    documentId: string,
    userId: string,
  ): Promise<ResumeDetailsRecord> {
    await this.getResumeAccess(workspaceId, documentId, userId);
    return (await resumeRepository.find(documentId)) ?? NEW_RESUME;
  }

  async updateDetails(
    workspaceId: string,
    documentId: string,
    userId: string,
    input: UpdateResumeInput,
  ): Promise<ResumeDetailsRecord> {
    const access = await this.getResumeAccess(workspaceId, documentId, userId);
    if (!access.canEdit) {
      throw new ForbiddenError("You do not have permission to edit this resume");
    }

    const changes: Partial<ResumeDetailsRecord> = {};
    if (input.fullName !== undefined) changes.fullName = input.fullName;
    if (input.headline !== undefined) changes.headline = input.headline;
    if (input.email !== undefined) changes.email = input.email;
    if (input.phone !== undefined) changes.phone = input.phone;
    if (input.city !== undefined) changes.city = input.city;
    if (input.links !== undefined) changes.links = input.links;
    if (input.design !== undefined) changes.design = input.design;
    if (input.style !== undefined) changes.style = input.style;
    if (input.paperSize !== undefined) changes.paperSize = input.paperSize;

    const details = await prisma.$transaction(
      async (tx) => {
        if (!(await documentRepository.lockForContentWrite(documentId, tx))) {
          throw new NotFoundError("Document not found");
        }
        await resumeRepository.save(documentId, changes, tx);
        return (await resumeRepository.find(documentId, tx)) ?? NEW_RESUME;
      },
      { maxWait: 10000, timeout: 10000 },
    );
    collaborationHooks.resumeChanged(documentId);
    return details;
  }

  /** What the user may do with the resume: 404 when they cannot see it, 400 for other types. */
  private async getResumeAccess(
    workspaceId: string,
    documentId: string,
    userId: string,
  ): Promise<ResolvedDocumentAccess> {
    const access = await documentAccessService.resolveDocumentAccess(
      workspaceId,
      documentId,
      userId,
    );
    const document = await documentRepository.findById(workspaceId, documentId);
    if (!document) {
      throw new NotFoundError("Document not found");
    }
    if (document.type !== "RESUME") {
      throw new BadRequestError("This document is not a resume");
    }
    return access;
  }
}

export const resumeService = new ResumeService();
