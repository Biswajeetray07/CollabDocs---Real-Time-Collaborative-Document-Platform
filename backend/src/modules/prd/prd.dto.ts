import type { PrdDetailsRecord } from "./prd.repository.js";

export interface PrdPersonDTO {
  id: string;
  name: string | null;
  email: string;
}

export interface PrdDetailsDTO {
  /** Who is responsible; null when nobody is, or they are no longer in the workspace. */
  owner: PrdPersonDTO | null;
  /** YYYY-MM-DD. */
  targetDate: string | null;
  /** Someone waits for an approval; null otherwise. `by` is null if that account was deleted. */
  reviewRequest: { by: PrdPersonDTO | null; at: Date } | null;
  /** null while it is not approved. */
  approval: {
    by: PrdPersonDTO | null;
    at: Date;
    /** The version saved when it was approved. */
    versionNumber: number;
    /** The text is no longer what was approved. */
    editedSince: boolean;
  } | null;
}

export function toPrdDetailsDTO(
  record: PrdDetailsRecord | null,
  owner: PrdPersonDTO | null,
  editedSince: boolean,
): PrdDetailsDTO {
  return {
    owner: owner && { id: owner.id, name: owner.name, email: owner.email },
    targetDate: record?.targetDate ? record.targetDate.toISOString().slice(0, 10) : null,
    reviewRequest: record?.reviewRequestedAt
      ? { by: record.reviewRequestedBy, at: record.reviewRequestedAt }
      : null,
    approval:
      record?.approvedAt && record.approvedVersionNumber !== null
        ? {
            by: record.approvedBy,
            at: record.approvedAt,
            versionNumber: record.approvedVersionNumber,
            editedSince,
          }
        : null,
  };
}
