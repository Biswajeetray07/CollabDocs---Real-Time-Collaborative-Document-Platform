import { prisma } from "../../lib/prisma.js";
import type { Prisma } from "../../generated/prisma/client.js";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../errors/app.error.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";
import {
  documentAccessService,
  type ResolvedDocumentAccess,
} from "../document-access/document-access.service.js";
import { documentRepository } from "../documents/document.repository.js";
import { findSource, lookUpDoi, searchSources, type SearchResult } from "./crossref.js";
import {
  paperRepository,
  type PaperDetailsRecord,
  type PaperSourceRecord,
} from "./paper.repository.js";
import {
  MAX_SOURCES,
  type FindSourceInput,
  type PaperSourceInput,
  type UpdatePaperInput,
} from "./paper.validator.js";
import { isSameSource } from "./source-match.js";

export type Paper = PaperDetailsRecord & { sources: PaperSourceRecord[] };

/** The source that was changed, and all of the paper's sources as they are now. */
export interface SourceChange {
  id: string;
  sources: PaperSourceRecord[];
}

/** The keys of the sources that were sent, in their order, and all of the paper's sources. */
export interface SourcesAdded {
  ids: string[];
  sources: PaperSourceRecord[];
}

/** A paper nobody changed the details of yet (as in the database schema). */
const NEW_PAPER: PaperDetailsRecord = {
  format: "IEEE",
  authors: [],
  keywords: [],
  instructor: "",
  course: "",
  dueDate: "",
};

/** Words that say little about a title. */
const SMALL_WORDS = new Set(["a", "an", "the", "on", "in", "of", "for", "to", "and"]);

/** A key for a new source, such as "lecun2015deep": first author, year, first word of the title. */
export function sourceKey(source: PaperSourceInput, taken: ReadonlySet<string>): string {
  const plain = (text: string) =>
    text
      .normalize("NFD")
      .replace(/[^a-z0-9]/gi, "")
      .toLowerCase()
      .slice(0, 30);
  const words = source.title.split(/[\s\p{Pd}]+/u).map(plain).filter(Boolean);
  const word = words.find((candidate) => !SMALL_WORDS.has(candidate)) ?? "";
  const surname = plain(source.authors[0]?.split(",")[0] ?? "");
  const base = `${surname}${plain(source.year)}${word}` || "source";

  let key = base;
  for (let copy = 2; taken.has(key); copy += 1) key = `${base}-${copy}`;
  return key;
}

/** One paper is one source: citing two copies of it would list it twice. */
function refuseSameDoi(source: PaperSourceInput, others: readonly PaperSourceRecord[]): void {
  const doi = source.doi.toLowerCase();
  if (doi && others.some((other) => other.doi.toLowerCase() === doi)) {
    throw new ConflictError("This DOI is already one of the paper's sources");
  }
}

/**
 * A research paper's format, authors, keywords, course and sources. Everyone who can open the
 * paper sees them; everyone who can edit it changes them.
 */
export class PaperService {
  async getDetails(workspaceId: string, documentId: string, userId: string): Promise<Paper> {
    await this.getPaperAccess(workspaceId, documentId, userId);
    return this.load(documentId);
  }

  async addSource(
    workspaceId: string,
    documentId: string,
    userId: string,
    source: PaperSourceInput,
  ): Promise<SourceChange> {
    return this.changeSources(workspaceId, documentId, userId, async (sources, tx) => {
      if (sources.length >= MAX_SOURCES) {
        throw new BadRequestError(`A paper can have at most ${MAX_SOURCES} sources`);
      }
      refuseSameDoi(source, sources);
      const id = sourceKey(source, new Set(sources.map((other) => other.id)));
      await paperRepository.saveSource(documentId, id, source, tx);
      return id;
    });
  }

  /** Adds those the paper does not have yet. `ids` has the key of each, new or not, in order. */
  async addSources(
    workspaceId: string,
    documentId: string,
    userId: string,
    sources: PaperSourceInput[],
  ): Promise<SourcesAdded> {
    await this.requireEditor(workspaceId, documentId, userId);
    return this.change(documentId, async (tx) => {
      const all = [...(await paperRepository.findSources(documentId, tx))];
      const taken = new Set(all.map(({ id }) => id));
      const added: PaperSourceRecord[] = [];
      const ids = sources.map((source) => {
        const same = all.find((other) => isSameSource(other, source));
        if (same) return same.id;
        const record = { ...source, id: sourceKey(source, taken) };
        taken.add(record.id);
        all.push(record);
        added.push(record);
        return record.id;
      });
      if (all.length > MAX_SOURCES) {
        throw new BadRequestError(`A paper can have at most ${MAX_SOURCES} sources`);
      }
      if (added.length > 0) await paperRepository.addSources(documentId, added, tx);
      return { ids, sources: all };
    });
  }

  async updateSource(
    workspaceId: string,
    documentId: string,
    userId: string,
    id: string,
    source: PaperSourceInput,
  ): Promise<SourceChange> {
    return this.changeSources(workspaceId, documentId, userId, async (sources, tx) => {
      const others = sources.filter((other) => other.id !== id);
      if (others.length === sources.length) throw new NotFoundError("Source not found");
      refuseSameDoi(source, others);
      await paperRepository.saveSource(documentId, id, source, tx);
      return id;
    });
  }

  /** Citations of it stay in the text, and are shown there as having no source. */
  async deleteSource(
    workspaceId: string,
    documentId: string,
    userId: string,
    id: string,
  ): Promise<SourceChange> {
    return this.changeSources(workspaceId, documentId, userId, async (_sources, tx) => {
      await paperRepository.deleteSource(documentId, id, tx);
      return id;
    });
  }

  /** What Crossref or DataCite says about a DOI, for the user to check. Nothing is saved. */
  async lookUpDoi(
    workspaceId: string,
    documentId: string,
    userId: string,
    doi: string,
  ): Promise<PaperSourceInput> {
    await this.requireEditor(workspaceId, documentId, userId);
    return lookUpDoi(doi);
  }

  /** The record of a source in a typed list, for the user to check. Nothing is saved. */
  async findSource(
    workspaceId: string,
    documentId: string,
    userId: string,
    sought: FindSourceInput,
  ): Promise<{ source: PaperSourceInput | null }> {
    await this.requireEditor(workspaceId, documentId, userId);
    return { source: await findSource(sought) };
  }

  /** Works about these words, for the user to choose from. Nothing is saved. */
  async searchSources(
    workspaceId: string,
    documentId: string,
    userId: string,
    words: string,
  ): Promise<{ results: SearchResult[] }> {
    await this.requireEditor(workspaceId, documentId, userId);
    return { results: await searchSources(words) };
  }

  async updateDetails(
    workspaceId: string,
    documentId: string,
    userId: string,
    input: UpdatePaperInput,
  ): Promise<Paper> {
    await this.requireEditor(workspaceId, documentId, userId);

    const changes: Partial<PaperDetailsRecord> = {};
    if (input.format !== undefined) changes.format = input.format;
    if (input.authors !== undefined) changes.authors = input.authors;
    if (input.keywords !== undefined) changes.keywords = input.keywords;
    if (input.instructor !== undefined) changes.instructor = input.instructor;
    if (input.course !== undefined) changes.course = input.course;
    if (input.dueDate !== undefined) changes.dueDate = input.dueDate;

    return this.change(documentId, async (tx) => {
      await paperRepository.save(documentId, changes, tx);
      return this.load(documentId, tx);
    });
  }

  private async load(documentId: string, tx?: Prisma.TransactionClient): Promise<Paper> {
    const details = (await paperRepository.find(documentId, tx)) ?? NEW_PAPER;
    return { ...details, sources: await paperRepository.findSources(documentId, tx) };
  }

  /** `change` gets the sources as they are, and returns the id of the one it changed. */
  private async changeSources(
    workspaceId: string,
    documentId: string,
    userId: string,
    change: (sources: PaperSourceRecord[], tx: Prisma.TransactionClient) => Promise<string>,
  ): Promise<SourceChange> {
    await this.requireEditor(workspaceId, documentId, userId);
    return this.change(documentId, async (tx) => {
      const id = await change(await paperRepository.findSources(documentId, tx), tx);
      return { id, sources: await paperRepository.findSources(documentId, tx) };
    });
  }

  /** Changes the paper while nobody else can, then tells everyone who has it open. */
  private async change<T>(
    documentId: string,
    run: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const result = await prisma.$transaction(
      async (tx) => {
        if (!(await documentRepository.lockForContentWrite(documentId, tx))) {
          throw new NotFoundError("Document not found");
        }
        return run(tx);
      },
      { maxWait: 10000, timeout: 10000 },
    );
    collaborationHooks.paperChanged(documentId);
    return result;
  }

  private async requireEditor(
    workspaceId: string,
    documentId: string,
    userId: string,
  ): Promise<void> {
    const access = await this.getPaperAccess(workspaceId, documentId, userId);
    if (!access.canEdit) {
      throw new ForbiddenError("You do not have permission to edit this paper");
    }
  }

  /** What the user may do with the paper: 404 when they cannot see it, 400 for other types. */
  private async getPaperAccess(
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
    if (document.type !== "RESEARCH_PAPER") {
      throw new BadRequestError("This document is not a research paper");
    }
    return access;
  }
}

export const paperService = new PaperService();
