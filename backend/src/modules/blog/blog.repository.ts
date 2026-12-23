import { prisma } from "../../lib/prisma.js";
import type { Prisma } from "../../generated/prisma/client.js";

const PERSON_SELECT = { select: { name: true, email: true } } as const;

/** A post without its text (which can be large): enough for its details and status. */
const POST_SELECT = {
  id: true,
  workspaceId: true,
  name: true,
  createdById: true,
  createdBy: { select: { name: true } },
  workspace: { select: { name: true } },
  blogDetails: {
    select: {
      summary: true,
      tags: true,
      slug: true,
      publishRequestedAt: true,
      publishRequestedById: true,
      publishRequestedBy: PERSON_SELECT,
    },
  },
  publishedPost: {
    select: {
      title: true,
      summary: true,
      tags: true,
      contentRevision: true,
      publishedAt: true,
      updatedAt: true,
      publishedBy: PERSON_SELECT,
    },
  },
} as const;

/** Everything a reader without an account may see. Nothing else of a post is ever public. */
const PUBLIC_SELECT = {
  title: true,
  summary: true,
  tags: true,
  content: true,
  author: true,
  publishedAt: true,
  updatedAt: true,
} as const;

/** The part of it that a link preview shows. */
const PREVIEW_SELECT = { title: true, summary: true, author: true } as const;

export type PublicPostPreview = Prisma.PublishedPostGetPayload<{ select: typeof PREVIEW_SELECT }>;
export type BlogPostRecord =Prisma.DocumentGetPayload<{ select: typeof POST_SELECT }>;
export type PublicPostRecord = Prisma.PublishedPostGetPayload<{ select: typeof PUBLIC_SELECT }>;

export interface BlogDetailsChanges {
  summary?: string;
  tags?: string[];
  slug?: string;
  publishRequestedAt?: Date | null;
  publishRequestedById?: string | null;
}

export interface PublishedCopy {
  title: string;
  summary: string;
  tags: string[];
  content: unknown;
  author: string | null;
  contentRevision: number;
  publishedById: string;
}

type Client = Prisma.TransactionClient | typeof prisma;

export class BlogRepository {
  /** null when the document does not exist. */
  async find(documentId: string, client: Client = prisma): Promise<BlogPostRecord | null> {
    return client.document.findUnique({ where: { id: documentId }, select: POST_SELECT });
  }

  /**
   * Applies the changes, creating the row on the first one. Call it in a transaction that holds
   * the document lock, so two first changes cannot both create it.
   */
  async save(
    documentId: string,
    changes: BlogDetailsChanges,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.blogDetails.upsert({
      where: { documentId },
      create: { documentId, ...changes },
      update: changes,
    });
  }

  /** The text as it is saved now, with its revision. */
  async findContent(
    documentId: string,
    client: Client = prisma,
  ): Promise<{ content: unknown; revision: number } | null> {
    return client.documentContent.findUnique({
      where: { documentId },
      select: { content: true, revision: true },
    });
  }

  /** The current revision, without loading the text. */
  async findContentRevision(documentId: string): Promise<number | null> {
    const row = await prisma.documentContent.findUnique({
      where: { documentId },
      select: { revision: true },
    });
    return row?.revision ?? null;
  }

  /** Makes this the copy readers see; the date it was first published stays. */
  async publish(
    documentId: string,
    copy: PublishedCopy,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const now = new Date();
    const data = { ...copy, content: copy.content as Prisma.InputJsonValue, updatedAt: now };
    await tx.publishedPost.upsert({
      where: { documentId },
      create: { documentId, ...data, publishedAt: now },
      update: data,
    });
  }

  async unpublish(documentId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.publishedPost.deleteMany({ where: { documentId } });
  }

  /** The text of the public copy, to compare with the current one. */
  async findPublishedContent(documentId: string): Promise<unknown> {
    const row = await prisma.publishedPost.findUnique({
      where: { documentId },
      select: { content: true },
    });
    return row?.content ?? null;
  }

  /**
   * Remembers that the text at `revision` still is the published one, so it is not compared
   * again. Does nothing if the post was published again meanwhile.
   */
  async confirmPublishedRevision(
    documentId: string,
    publishedRevision: number,
    revision: number,
  ): Promise<void> {
    await prisma.publishedPost.updateMany({
      where: { documentId, contentRevision: publishedRevision },
      data: { contentRevision: revision },
    });
  }

  /** The public copy at this address; null when there is none (never published, or taken down). */
  async findPublic(slug: string): Promise<PublicPostRecord | null> {
    const row = await prisma.blogDetails.findUnique({
      where: { slug },
      select: { document: { select: { publishedPost: { select: PUBLIC_SELECT } } } },
    });
    return row?.document.publishedPost ?? null;
  }

  /** What a link to the public copy shows, without loading its text; null when there is none. */
  async findPublicPreview(slug: string): Promise<PublicPostPreview | null> {
    const row = await prisma.blogDetails.findUnique({
      where: { slug },
      select: { document: { select: { publishedPost: { select: PREVIEW_SELECT } } } },
    });
    return row?.document.publishedPost ?? null;
  }
}

export const blogRepository = new BlogRepository();
