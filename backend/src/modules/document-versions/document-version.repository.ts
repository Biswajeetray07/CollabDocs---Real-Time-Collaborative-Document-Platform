import { prisma } from "../../lib/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";
import type {
  DocumentVersionKindDTO,
  RawDocumentVersionRecord,
  RawDocumentVersionSummaryRecord,
} from "./document-version.dto.js";
import type { RawDocumentContentRecord } from "../document-content/document-content.dto.js";
import {
  DEFAULT_LIST_VERSIONS_LIMIT,
  MAX_SAVED_VERSIONS_PER_DOCUMENT,
} from "./document-version.validator.js";
import { documentRepository } from "../documents/document.repository.js";
import { isJsonEqual } from "../../lib/json-equal.js";

/** True if the ProseMirror JSON has at least one block (an empty document is not worth keeping). */
function hasContent(content: unknown): boolean {
  return (
    typeof content === "object" &&
    content !== null &&
    Array.isArray((content as { content?: unknown }).content) &&
    (content as { content: unknown[] }).content.length > 0
  );
}

/**
 * Maximum number of attempts to resolve a concurrent versionNumber allocation collision.
 * Owned strictly by the repository to prevent callers from driving infinite retry loops.
 */
const MAX_VERSION_NUMBER_RETRIES = 3;

/**
 * Name of the unique index backing @@unique([documentId, versionNumber])
 * (see migration 20261001175845_add_document_version).
 */
const VERSION_NUMBER_UNIQUE_INDEX = "document_versions_documentId_versionNumber_key";

/**
 * Extracts the constraint reported by a Prisma 7 driver adapter, if present.
 *
 * With @prisma/adapter-pg, a P2002 carries `meta.driverAdapterError`, a DriverAdapterError whose
 * `cause` is the adapter's mapped error: `{ kind: "UniqueConstraintViolation", constraint, table,
 * originalCode, originalMessage }`, where `constraint` is `{ index: <constraint name> }` when
 * PostgreSQL reports one, otherwise `{ fields: [...] }` parsed from the error detail.
 * Returns undefined for missing or malformed metadata.
 */
function getAdapterConstraint(
  meta: Record<string, unknown> | undefined,
): { index?: unknown; fields?: unknown } | undefined {
  const driverAdapterError = meta?.driverAdapterError;
  if (typeof driverAdapterError !== "object" || driverAdapterError === null) {
    return undefined;
  }
  const cause = (driverAdapterError as { cause?: unknown }).cause;
  if (typeof cause !== "object" || cause === null) {
    return undefined;
  }
  const constraint = (cause as { constraint?: unknown }).constraint;
  if (typeof constraint !== "object" || constraint === null) {
    return undefined;
  }
  return constraint as { index?: unknown; fields?: unknown };
}

/**
 * Standard creator selection matching our VersionCreatorDTO contract.
 * Ensures the repository only queries safe public fields (id, email, name).
 */
const CREATOR_SELECT = {
  id: true,
  email: true,
  name: true,
} as const;

/**
 * Pagination options for listing versions.
 */
export interface ListVersionsOptions {
  limit?: number;
  offset?: number;
}

/**
 * Discriminated result contract for version creation.
 * Cleanly separates success from version-number allocation conflicts
 * without leaking raw Prisma error structures to the service layer.
 */
export type CreateVersionResult =
  | { status: "SUCCESS"; data: RawDocumentVersionRecord }
  | { status: "NOT_FOUND" }
  | { status: "LIMIT_REACHED" }
  | { status: "VERSION_NUMBER_CONFLICT" };

/** What deleteVersion removed. */
export interface DeletedVersion {
  versionNumber: number;
  kind: DocumentVersionKindDTO;
  name: string | null;
}

export interface CreateVersionOptions {
  /** Defaults to MANUAL. */
  kind?: DocumentVersionKindDTO;
  name?: string | null;
}

/**
 * Result of replacing the automatic version:
 * - SUCCESS: the previous AUTO version (if any) was deleted and this one inserted.
 * - UNCHANGED: nothing written; the content is empty or equals the latest version.
 * - NOT_FOUND: the document no longer exists.
 */
export type ReplaceAutoVersionResult =
  | { status: "SUCCESS"; data: RawDocumentVersionRecord }
  | { status: "UNCHANGED" }
  | { status: "NOT_FOUND" }
  | { status: "VERSION_NUMBER_CONFLICT" };

/** Name of the automatic version a restore keeps, e.g. "Before restoring version 3". */
export function beforeRestoreVersionName(versionNumber: number): string {
  return `Before restoring version ${versionNumber}`;
}

/** Name of the version a restore writes, e.g. "Restored from version 3". */
export function restoredVersionName(versionNumber: number): string {
  return `Restored from version ${versionNumber}`;
}

/**
 * Discriminated result contract for atomic version restore transactions.
 * Allows the service layer to precisely map database outcomes into
 * appropriate domain exceptions (404 NotFound vs 409 Conflict).
 */
export type RestoreVersionResult =
  | {
      status: "SUCCESS";
      data: {
        version: RawDocumentVersionRecord;
        content: RawDocumentContentRecord;
      };
    }
  | { status: "VERSION_NOT_FOUND" }
  | { status: "CONTENT_NOT_FOUND" }
  | { status: "CONTENT_CONFLICT"; currentRevision: number }
  | { status: "LIMIT_REACHED" }
  | { status: "VERSION_NUMBER_CONFLICT" };

export class DocumentVersionRepository {
  /**
   * Helper to verify if a caught error is specifically a unique constraint
   * violation on the compound (documentId, versionNumber) database key.
   *
   * Stricter Invariant:
   * Matches only that constraint, avoiding accidental matches on any other unique constraint.
   * 1. Prisma 7 driver adapter metadata (DATA-01): `meta.driverAdapterError.cause.constraint`
   *    - `{ index }`: must be exactly VERSION_NUMBER_UNIQUE_INDEX.
   *    - `{ fields }`: must be exactly documentId + versionNumber (PostgreSQL quotes
   *      mixed-case identifiers in the error detail, so quotes are stripped).
   * 2. Legacy `meta.target` (engines without a driver adapter): must include both fields.
   */
  private isVersionNumberConflict(error: unknown): boolean {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const constraint = getAdapterConstraint(error.meta);
      const index = constraint?.index;
      const reportedFields = constraint?.fields;
      if (typeof index === "string") {
        return index === VERSION_NUMBER_UNIQUE_INDEX;
      }
      if (Array.isArray(reportedFields)) {
        const fields = reportedFields
          .filter((field): field is string => typeof field === "string")
          .map((field) => field.replace(/"/g, ""));
        return (
          fields.length === 2 &&
          fields.includes("documentId") &&
          fields.includes("versionNumber")
        );
      }

      const target = error.meta?.target;
      if (Array.isArray(target)) {
        return (
          target.includes("documentId") &&
          target.includes("versionNumber")
        );
      }
      if (typeof target === "string") {
        return (
          target.includes("documentId") &&
          target.includes("versionNumber")
        );
      }
    }
    return false;
  }

  /**
   * READ: Retrieves the most recent historical version for a document.
   * Useful for checking latest versionNumber or detecting redundant snapshots.
   * Returns null if no versions exist yet.
   */
  async findLatestByDocumentId(
    documentId: string,
    options: { excludeAuto?: boolean } = {},
  ): Promise<RawDocumentVersionRecord | null> {
    return prisma.documentVersion.findFirst({
      where: options.excludeAuto ? { documentId, kind: { not: "AUTO" } } : { documentId },
      orderBy: { versionNumber: "desc" },
      include: {
        createdBy: {
          select: CREATOR_SELECT,
        },
      },
    });
  }

  /**
   * READ: Retrieves only the latest version number for a document.
   * Lightweight projection avoiding full JSON content transfer when
   * calculating the next sequential version number.
   * Returns null if no versions exist yet.
   */
  async findLatestVersionNumberByDocumentId(
    documentId: string,
  ): Promise<number | null> {
    const latest = await prisma.documentVersion.findFirst({
      where: { documentId },
      orderBy: { versionNumber: "desc" },
      select: {
        versionNumber: true,
      },
    });

    return latest ? latest.versionNumber : null;
  }

  /**
   * READ (LIST): Retrieves historical version metadata summaries for a document.
   *
   * Performance & Design Invariants:
   * 1. OMITS `content` via Prisma `select` projection: prevents heavy JSON payloads from
   *    swamping database memory, network bandwidth, and Node.js JSON parsing.
   * 2. Ordering: strictly newest first (`versionNumber: "desc"`), matching user expectation
   *    in a history UI.
   * 3. Clean offset/limit pagination to handle documents with long version histories.
   * 4. API-03A: never unbounded. An omitted limit falls back to DEFAULT_LIST_VERSIONS_LIMIT
   *    (the same default the HTTP query schema applies) and an omitted offset to 0, so internal
   *    callers that pass no options cannot load an entire history. Explicit values are kept.
   */
  async listVersions(
    documentId: string,
    options: ListVersionsOptions = {},
  ): Promise<RawDocumentVersionSummaryRecord[]> {
    const { limit = DEFAULT_LIST_VERSIONS_LIMIT, offset = 0 } = options;

    return prisma.documentVersion.findMany({
      where: { documentId },
      orderBy: { versionNumber: "desc" },
      take: limit,
      skip: offset,
      select: {
        id: true,
        documentId: true,
        versionNumber: true,
        kind: true,
        name: true,
        createdById: true,
        createdAt: true,
        createdBy: {
          select: CREATOR_SELECT,
        },
      },
    });
  }

  /**
   * READ (SINGLE): Retrieves a specific historical version including its full content JSON.
   *
   * Scoped Multi-Tenant Security Invariant:
   * Looks up by the compound key `(documentId, versionNumber)`.
   * Version numbers are scoped per document, not globally. Filtering by both ensures
   * a client can never view another document's version by manipulating versionNumber.
   */
  async findByVersionNumber(
    documentId: string,
    versionNumber: number,
  ): Promise<RawDocumentVersionRecord | null> {
    return prisma.documentVersion.findUnique({
      where: {
        documentId_versionNumber: {
          documentId,
          versionNumber,
        },
      },
      include: {
        createdBy: {
          select: CREATOR_SELECT,
        },
      },
    });
  }

  /**
   * DELETE: permanently removes one version, scoped by the compound key (documentId,
   * versionNumber) so another document's version can never be reached. A single statement, so
   * no transaction or document lock: a restore that already read this version keeps its copy.
   * Returns what was deleted (for the activity entry), or null when no such version exists.
   * Its number is never reused: new versions are numbered after the latest one.
   */
  async deleteVersion(
    documentId: string,
    versionNumber: number,
  ): Promise<DeletedVersion | null> {
    try {
      return await prisma.documentVersion.delete({
        where: { documentId_versionNumber: { documentId, versionNumber } },
        select: { versionNumber: true, kind: true, name: true },
      });
    } catch (error) {
      // P2025: the record to delete does not exist (never did, or deleted meanwhile)
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
        return null;
      }
      throw error;
    }
  }

  /**
   * Version cap (MAX_SAVED_VERSIONS_PER_DOCUMENT): decides which versions to remove so one more
   * saved version fits. Must run inside a transaction that holds the document lock, so two
   * writers of the same document cannot both see room for one more.
   *
   * - Below the cap: nothing to remove ([]).
   * - At or over it: the oldest removable versions, enough to make room for one. Removable means
   *   nobody named it: an unnamed MANUAL version, or a RESTORE version (its name, "Restored from
   *   version N", is written by the server). A MANUAL version a person named is never removed,
   *   nor is the AUTO version (it is not counted), nor `keepVersionNumber` (the version being
   *   restored).
   * - Nothing removable: null. The caller refuses the write instead of growing past the cap.
   *
   * If fewer removable versions exist than the excess (only possible after the cap is lowered),
   * the ones found are removed and the count still never grows.
   */
  private async findVersionsToPrune(
    tx: Prisma.TransactionClient,
    documentId: string,
    keepVersionNumber?: number,
  ): Promise<string[] | null> {
    const saved = await tx.documentVersion.count({
      where: { documentId, kind: { not: "AUTO" } },
    });
    const excess = saved - MAX_SAVED_VERSIONS_PER_DOCUMENT + 1;
    if (excess <= 0) {
      return [];
    }

    const removable = await tx.documentVersion.findMany({
      where: {
        documentId,
        ...(keepVersionNumber !== undefined && {
          versionNumber: { not: keepVersionNumber },
        }),
        OR: [{ kind: "MANUAL", name: null }, { kind: "RESTORE" }],
      },
      orderBy: { versionNumber: "asc" },
      take: excess,
      select: { id: true },
    });

    return removable.length > 0 ? removable.map((version) => version.id) : null;
  }

  /**
   * CREATE: Inserts an immutable historical version snapshot.
   *
   * In one transaction, holding the document lock (serializes with restores, content writes,
   * automatic versions and other saves of the same document):
   * 1. NOT_FOUND if the document is gone.
   * 2. Version cap: LIMIT_REACHED (nothing written) if the document already keeps
   *    MAX_SAVED_VERSIONS_PER_DOCUMENT versions and every one of them was named by a person;
   *    otherwise the oldest unnamed versions over the cap are deleted (findVersionsToPrune).
   * 3. The next versionNumber is computed before that delete, so a number is never reused.
   * 4. A P2002 on (documentId, versionNumber) rolls the transaction back and a fresh one is
   *    retried (up to MAX_VERSION_NUMBER_RETRIES); then `{ status: "VERSION_NUMBER_CONFLICT" }`.
   *    The lock makes this rare, but it is kept as a safety net.
   */
  async createVersion(
    documentId: string,
    content: unknown,
    createdById: string | null,
    options: CreateVersionOptions = {},
  ): Promise<CreateVersionResult> {
    for (let attempts = 1; attempts <= MAX_VERSION_NUMBER_RETRIES; attempts++) {
      try {
        return await prisma.$transaction(
          async (tx): Promise<CreateVersionResult> => {
            const documentExists = await documentRepository.lockForContentWrite(documentId, tx);
            if (!documentExists) {
              return { status: "NOT_FOUND" };
            }

            const toPrune = await this.findVersionsToPrune(tx, documentId);
            if (toPrune === null) {
              return { status: "LIMIT_REACHED" };
            }

            const latest = await tx.documentVersion.findFirst({
              where: { documentId },
              orderBy: { versionNumber: "desc" },
              select: { versionNumber: true },
            });

            if (toPrune.length > 0) {
              await tx.documentVersion.deleteMany({ where: { id: { in: toPrune } } });
            }

            const created = await tx.documentVersion.create({
              data: {
                documentId,
                versionNumber: latest ? latest.versionNumber + 1 : 1,
                kind: options.kind ?? "MANUAL",
                name: options.name ?? null,
                content: content as Prisma.InputJsonValue,
                createdById,
              },
              include: {
                createdBy: {
                  select: CREATOR_SELECT,
                },
              },
            });

            return { status: "SUCCESS", data: created };
          },
          { maxWait: 10000, timeout: 10000 },
        );
      } catch (error) {
        // Is this specifically our compound (documentId, versionNumber) collision?
        if (this.isVersionNumberConflict(error)) {
          if (attempts < MAX_VERSION_NUMBER_RETRIES) {
            continue;
          }
          return { status: "VERSION_NUMBER_CONFLICT" };
        }

        // Any other error (database disconnect, foreign key violation) is rethrown
        throw error;
      }
    }

    return { status: "VERSION_NUMBER_CONFLICT" };
  }

  /**
   * AUTOMATIC VERSION: keeps `content` as the document's single AUTO version, replacing the
   * previous one, so automatic history never grows beyond one entry per document.
   *
   * In one transaction, holding the document lock (serializes with restores, content writes and
   * other replacements of the same document):
   * 1. Nothing is written if the document is gone (NOT_FOUND), the content is empty, or it equals
   *    the latest version (UNCHANGED): that state is already in the history.
   * 2. The previous AUTO version is deleted and the new one inserted with the next number
   *    (computed before the delete, so a number is never reused). createdById is null: the
   *    system took it.
   */
  async replaceAutoVersion(
    documentId: string,
    content: unknown,
    name: string,
  ): Promise<ReplaceAutoVersionResult> {
    if (!hasContent(content)) {
      return { status: "UNCHANGED" };
    }

    for (let attempts = 1; attempts <= MAX_VERSION_NUMBER_RETRIES; attempts++) {
      try {
        return await prisma.$transaction(
          async (tx): Promise<ReplaceAutoVersionResult> => {
            const documentExists = await documentRepository.lockForContentWrite(documentId, tx);
            if (!documentExists) {
              return { status: "NOT_FOUND" };
            }

            const latest = await tx.documentVersion.findFirst({
              where: { documentId },
              orderBy: { versionNumber: "desc" },
              select: { versionNumber: true, content: true },
            });
            if (latest && isJsonEqual(latest.content, content)) {
              return { status: "UNCHANGED" };
            }

            await tx.documentVersion.deleteMany({ where: { documentId, kind: "AUTO" } });
            const created = await tx.documentVersion.create({
              data: {
                documentId,
                versionNumber: latest ? latest.versionNumber + 1 : 1,
                kind: "AUTO",
                name,
                content: content as Prisma.InputJsonValue,
                createdById: null,
              },
              include: { createdBy: { select: CREATOR_SELECT } },
            });
            return { status: "SUCCESS", data: created };
          },
          { maxWait: 10000, timeout: 10000 },
        );
      } catch (error) {
        if (this.isVersionNumberConflict(error) && attempts < MAX_VERSION_NUMBER_RETRIES) {
          continue;
        }
        if (this.isVersionNumberConflict(error)) {
          return { status: "VERSION_NUMBER_CONFLICT" };
        }
        throw error;
      }
    }

    return { status: "VERSION_NUMBER_CONFLICT" };
  }

  /**
   * ATOMIC RESTORE: Restores historical version content into DocumentContent with strict OCC.
   *
   * Database Invariants & Transaction Lifecycle:
   * 1. Runs completely inside an interactive Prisma transaction (prisma.$transaction).
   * 2. Step 1: Reads requested historical version inside the transaction using the scoped
   *    compound key (documentId, targetVersionNumber). Returns VERSION_NOT_FOUND if missing.
   * 3. Step 2: Executes atomic conditional update on DocumentContent matching
   *    WHERE documentId = :id AND revision = :expectedRevision.
   * 4. Step 3: If 0 rows matched, inspects table to return CONTENT_NOT_FOUND vs CONTENT_CONFLICT.
   *    Aborts immediately before touching history.
   * 5. Step 4: Computes next versionNumber for the new restore event.
   * 6. Step 5: Inserts new restore snapshot record into DocumentVersion.
   * 7. Step 6: Commits transaction and returns both the new version and updated content.
   * 8. If P2002 version-number collision occurs on create, the entire transaction rolls back
   *    and a fresh transaction is retried up to MAX_VERSION_NUMBER_RETRIES.
   *
   * API-08: the document row is locked FIRST (lockForContentWrite), so a restore locks
   * document → content like document deletion does, and after a successful content update
   * `Document.updatedAt` is set to the same `now` written to `DocumentContent.updatedAt`.
   * Failed restores (VERSION_NOT_FOUND, CONTENT_NOT_FOUND, CONTENT_CONFLICT) write nothing.
   *
   * Minimal history (real-time collaboration):
   * - `expectedRevision` is optional; without it the restore applies to whatever is current.
   * - The content being replaced is kept as the document's single AUTO version ("Before
   *   restoring version N"), replacing the previous AUTO, unless it is empty or already equals
   *   the restored content or the latest version.
   * - The restore snapshot has kind RESTORE and is named "Restored from version N".
   * - Version cap (findVersionsToPrune): the oldest unnamed versions over the cap are deleted
   *   before the RESTORE insert; LIMIT_REACHED (nothing written) when every kept version is named.
   */
  async restoreVersion(
    documentId: string,
    targetVersionNumber: number,
    expectedRevision: number | undefined,
    actorUserId: string,
  ): Promise<RestoreVersionResult> {
    let attempts = 0;

    while (attempts < MAX_VERSION_NUMBER_RETRIES) {
      attempts++;

      try {
        return await prisma.$transaction(
          async (tx) => {
          // 0. API-08: lock the parent document before the content row. If the document is
          //    gone, its versions were cascade-deleted with it, so the lookup below returns
          //    VERSION_NOT_FOUND exactly as before.
          await documentRepository.lockForContentWrite(documentId, tx);

          // 1. Locate the requested historical version inside the transaction
          const targetVersion = await tx.documentVersion.findUnique({
            where: {
              documentId_versionNumber: {
                documentId,
                versionNumber: targetVersionNumber,
              },
            },
          });

          if (!targetVersion) {
            return { status: "VERSION_NOT_FOUND" };
          }

          // 1a. Version cap, decided before anything is written: a refusal leaves the document
          //     untouched. The restored version itself is never removed.
          const toPrune = await this.findVersionsToPrune(tx, documentId, targetVersionNumber);
          if (toPrune === null) {
            return { status: "LIMIT_REACHED" };
          }

          // 1b. The content about to be replaced (kept as the AUTO version below). The
          //     document lock blocks every other content writer, so it cannot change before
          //     the update.
          const previous = await tx.documentContent.findUnique({
            where: { documentId },
            select: { content: true },
          });

          // 2. Perform atomic conditional update on current DocumentContent (OCC when a
          //    revision was supplied)
          const now = new Date();
          const updatedRecords = await tx.documentContent.updateManyAndReturn({
            where:
              expectedRevision === undefined
                ? { documentId }
                : { documentId, revision: expectedRevision },
            data: {
              content: targetVersion.content as Prisma.InputJsonValue,
              // Real-time collaboration: the live Yjs state no longer matches the content.
              // Cleared here, so the next live session is rebuilt from this JSON; the service
              // closes any open session (RESET) after the commit.
              yjsState: null,
              revision: {
                increment: 1,
              },
              updatedAt: now,
            },
          });

          // 3. If 0 rows matched, distinguish between missing record and stale revision conflict
          if (updatedRecords.length === 0) {
            const current = await tx.documentContent.findUnique({
              where: { documentId },
              select: { revision: true },
            });

            if (!current) {
              return { status: "CONTENT_NOT_FOUND" };
            }

            return {
              status: "CONTENT_CONFLICT",
              currentRevision: current.revision,
            };
          }

          // 3b. API-08: the content changed, so the document was modified at the same instant
          await tx.document.update({
            where: { id: documentId },
            data: { updatedAt: now },
          });

          // 4. Compute next versionNumber for the new historical snapshot
          const latest = await tx.documentVersion.findFirst({
            where: { documentId },
            orderBy: { versionNumber: "desc" },
            select: { versionNumber: true },
          });

          let nextVersionNumber = latest ? latest.versionNumber + 1 : 1;

          // 4b. Keep the replaced content as the single AUTO version, unless it is empty or
          //     already in the history (equals the restored version or the latest version)
          const previousContent = previous?.content;
          if (hasContent(previousContent) && !isJsonEqual(previousContent, targetVersion.content)) {
            const latestContent = await tx.documentVersion.findFirst({
              where: { documentId },
              orderBy: { versionNumber: "desc" },
              select: { content: true },
            });
            if (!latestContent || !isJsonEqual(latestContent.content, previousContent)) {
              await tx.documentVersion.deleteMany({ where: { documentId, kind: "AUTO" } });
              await tx.documentVersion.create({
                data: {
                  documentId,
                  versionNumber: nextVersionNumber,
                  kind: "AUTO",
                  name: beforeRestoreVersionName(targetVersionNumber),
                  content: previousContent as Prisma.InputJsonValue,
                  createdById: null,
                },
              });
              nextVersionNumber++;
            }
          }

          // 4c. Make room under the version cap (numbers were computed above, so none is reused)
          if (toPrune.length > 0) {
            await tx.documentVersion.deleteMany({ where: { id: { in: toPrune } } });
          }

          // 5. Insert the restore history milestone snapshot
          const restoreVersion = await tx.documentVersion.create({
            data: {
              documentId,
              versionNumber: nextVersionNumber,
              kind: "RESTORE",
              name: restoredVersionName(targetVersionNumber),
              content: targetVersion.content as Prisma.InputJsonValue,
              createdById: actorUserId,
            },
            include: {
              createdBy: {
                select: CREATOR_SELECT,
              },
            },
          });

          return {
            status: "SUCCESS",
            data: {
              version: restoreVersion,
              content: updatedRecords[0],
            },
          };
          },
          { maxWait: 10000, timeout: 15000 },
        );
      } catch (error) {
        // Inspect: Is this specifically our compound (documentId, versionNumber) collision?
        if (this.isVersionNumberConflict(error)) {
          if (attempts < MAX_VERSION_NUMBER_RETRIES) {
            continue;
          }
          return { status: "VERSION_NUMBER_CONFLICT" };
        }

        // Any other error (database disconnect, foreign key violation) is rethrown
        throw error;
      }
    }

    return { status: "VERSION_NUMBER_CONFLICT" };
  }
}

export const documentVersionRepository = new DocumentVersionRepository();
