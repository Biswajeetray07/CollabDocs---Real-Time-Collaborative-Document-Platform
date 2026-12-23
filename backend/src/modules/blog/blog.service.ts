import { prisma } from "../../lib/prisma.js";
import { isJsonEqual } from "../../lib/json-equal.js";
import { NotificationEventType, type Prisma } from "../../generated/prisma/client.js";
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
import { membershipRepository } from "../memberships/membership.repository.js";
import type { NotificationRecordWithActor } from "../notifications/notification.repository.js";
import { notificationService } from "../notifications/notification.service.js";
import { notificationSocketEmitter } from "../notifications/notification.socket-emitter.js";
import { prdRepository } from "../prd/prd.repository.js";
import { toBlogDetailsDTO, type BlogDetailsDTO } from "./blog.dto.js";
import {
  blogRepository,
  type BlogDetailsChanges,
  type BlogPostRecord,
  type PublicPostPreview,
  type PublicPostRecord,
} from "./blog.repository.js";
import { createSlug } from "./blog.slug.js";
import type { UpdateBlogInput } from "./blog.validator.js";

const NOT_REQUESTED = { publishRequestedAt: null, publishRequestedById: null } as const;

/** Any text at all in the editor's JSON. */
function hasText(node: unknown): boolean {
  if (typeof node !== "object" || node === null) return false;
  const { text, content } = node as { text?: unknown; content?: unknown };
  if (typeof text === "string" && text.trim() !== "") return true;
  return Array.isArray(content) && content.some(hasText);
}

/**
 * A blog post's summary and tags, and publishing it.
 *
 * - Everyone who can open the post sees them; editors change them, and ask for publishing.
 * - Only workspace owners and admins publish, update or unpublish: it puts text on the open
 *   internet, so someone responsible for the workspace decides.
 * - Readers get a copy made when it was published. Later edits stay private until it is
 *   published again.
 */
export class BlogService {
  async getDetails(
    workspaceId: string,
    documentId: string,
    userId: string,
  ): Promise<BlogDetailsDTO> {
    await this.getPostAccess(workspaceId, documentId, userId);
    return this.toDTO(await this.getPost(documentId));
  }

  /** What a link to the published copy shows, for anyone; null when there is no such post. */
  async getPublicPreview(slug: string): Promise<PublicPostPreview | null> {
    return blogRepository.findPublicPreview(slug);
  }

  /** The published copy, for anyone. Like its preview, it needs no account. */
  async getPublicPost(slug: string): Promise<PublicPostRecord> {
    const post = await blogRepository.findPublic(slug);
    if (!post) {
      throw new NotFoundError("Post not found");
    }
    return post;
  }

  /** Changes the summary or the tags (editors). */
  async updateDetails(
    workspaceId: string,
    documentId: string,
    userId: string,
    input: UpdateBlogInput,
  ): Promise<BlogDetailsDTO> {
    this.assertCanEdit(await this.getPostAccess(workspaceId, documentId, userId));

    const changes: BlogDetailsChanges = {};
    if (input.summary !== undefined) changes.summary = input.summary;
    if (input.tags !== undefined) changes.tags = input.tags;

    return this.change(documentId, async (tx) => {
      await blogRepository.save(documentId, changes, tx);
      return [];
    });
  }

  /**
   * Asks the workspace's owners and admins to publish it, or to publish its changes (editors).
   * Asking twice notifies nobody again.
   */
  async requestPublish(
    workspaceId: string,
    documentId: string,
    userId: string,
  ): Promise<BlogDetailsDTO> {
    this.assertCanEdit(await this.getPostAccess(workspaceId, documentId, userId));

    await collaborationHooks.flushDocument(documentId);
    const before = await this.getPost(documentId);
    if (before.publishedPost && !(await this.isEditedSince(before))) {
      throw new ConflictError("This post is published and has not changed since");
    }

    return this.change(documentId, async (tx, post) => {
      if (post.blogDetails?.publishRequestedAt) return [];
      await blogRepository.save(
        documentId,
        { publishRequestedAt: new Date(), publishRequestedById: userId },
        tx,
      );
      return this.notify(
        tx,
        post,
        userId,
        NotificationEventType.BLOG_PUBLISH_REQUESTED,
        await prdRepository.findApproverIds(workspaceId, tx),
      );
    });
  }

  /** Takes the request back (editors). */
  async withdrawRequest(
    workspaceId: string,
    documentId: string,
    userId: string,
  ): Promise<BlogDetailsDTO> {
    this.assertCanEdit(await this.getPostAccess(workspaceId, documentId, userId));
    return this.change(documentId, async (tx) => {
      await blogRepository.save(documentId, NOT_REQUESTED, tx);
      return [];
    });
  }

  /**
   * Makes the post as it is now public, or replaces the public copy with it (workspace owners and
   * admins). Its author and whoever asked for it are notified.
   */
  async publish(workspaceId: string, documentId: string, userId: string): Promise<BlogDetailsDTO> {
    this.assertCanPublish(await this.getPostAccess(workspaceId, documentId, userId));

    // Live edits are saved first, so the copy has them
    await collaborationHooks.flushDocument(documentId);

    return this.change(documentId, async (tx, post) => {
      const text = await blogRepository.findContent(documentId, tx);
      if (!text || !hasText(text.content)) {
        throw new BadRequestError("Write something before publishing this post");
      }
      const details = post.blogDetails;
      await blogRepository.publish(
        documentId,
        {
          title: post.name,
          summary: details?.summary ?? "",
          tags: details?.tags ?? [],
          content: text.content,
          author: post.createdBy.name,
          contentRevision: text.revision,
          publishedById: userId,
        },
        tx,
      );
      await blogRepository.save(
        documentId,
        { ...NOT_REQUESTED, slug: details?.slug ?? createSlug(post.name) },
        tx,
      );

      // Someone who left the workspace since hears nothing more about it
      const waiting = new Set([post.createdById, details?.publishRequestedById]);
      const recipientIds: string[] = [];
      for (const id of waiting) {
        if (id && (await membershipRepository.findMembership(workspaceId, id, tx))) {
          recipientIds.push(id);
        }
      }
      return this.notify(tx, post, userId, NotificationEventType.BLOG_PUBLISHED, recipientIds);
    });
  }

  /** Takes the public copy away (workspace owners and admins). The post itself stays. */
  async unpublish(
    workspaceId: string,
    documentId: string,
    userId: string,
  ): Promise<BlogDetailsDTO> {
    this.assertCanPublish(await this.getPostAccess(workspaceId, documentId, userId));
    return this.change(documentId, async (tx) => {
      await blogRepository.unpublish(documentId, tx);
      return [];
    });
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  /** What the user may do with the post: 404 when they cannot see it, 400 for other types. */
  private async getPostAccess(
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
    if (document.type !== "BLOG_POST") {
      throw new BadRequestError("This document is not a blog post");
    }
    return access;
  }

  private assertCanEdit(access: ResolvedDocumentAccess): void {
    if (!access.canEdit) {
      throw new ForbiddenError("You do not have permission to edit this blog post");
    }
  }

  private assertCanPublish(access: ResolvedDocumentAccess): void {
    if (!access.canManageAccess) {
      throw new ForbiddenError("Only workspace owners and admins can publish a blog post");
    }
  }

  private async getPost(
    documentId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<BlogPostRecord> {
    const post = await blogRepository.find(documentId, tx);
    if (!post) {
      throw new NotFoundError("Document not found");
    }
    return post;
  }

  /**
   * Runs a change in one transaction holding the document lock, then (after the commit) sends
   * its notifications and tells everyone who has the post open.
   */
  private async change(
    documentId: string,
    write: (
      tx: Prisma.TransactionClient,
      post: BlogPostRecord,
    ) => Promise<NotificationRecordWithActor[]>,
  ): Promise<BlogDetailsDTO> {
    const { post, notifications } = await prisma.$transaction(
      async (tx) => {
        if (!(await documentRepository.lockForContentWrite(documentId, tx))) {
          throw new NotFoundError("Document not found");
        }
        const notifications = await write(tx, await this.getPost(documentId, tx));
        return { post: await this.getPost(documentId, tx), notifications };
      },
      { maxWait: 10000, timeout: 10000 },
    );

    notificationSocketEmitter.emitNotificationsCreated(notifications);
    collaborationHooks.blogChanged(documentId);
    return this.toDTO(post);
  }

  /** One notification per recipient, except the person who did it. */
  private async notify(
    tx: Prisma.TransactionClient,
    post: BlogPostRecord,
    actorId: string,
    eventType: "BLOG_PUBLISH_REQUESTED" | "BLOG_PUBLISHED",
    recipientIds: string[],
  ): Promise<NotificationRecordWithActor[]> {
    const others = recipientIds.filter((id) => id !== actorId);
    if (others.length === 0) return [];
    return notificationService.createNotifications(
      tx,
      others.map((recipientId) => ({
        eventType,
        recipientId,
        actorId,
        workspaceId: post.workspaceId,
        documentId: post.id,
        data: { documentTitle: post.name, workspaceName: post.workspace.name },
      })),
    );
  }

  /** The post differs from what readers see. An edit that was undone does not count. */
  private async isEditedSince(post: BlogPostRecord): Promise<boolean> {
    const { publishedPost: published, blogDetails: details } = post;
    if (!published) return false;
    if (
      published.title !== post.name ||
      published.summary !== (details?.summary ?? "") ||
      !isJsonEqual(published.tags, details?.tags ?? [])
    ) {
      return true;
    }
    // The usual case, without loading either text: nothing was written since
    if ((await blogRepository.findContentRevision(post.id)) === published.contentRevision) {
      return false;
    }

    const [current, publishedText] = await Promise.all([
      blogRepository.findContent(post.id),
      blogRepository.findPublishedContent(post.id),
    ]);
    if (!current || !isJsonEqual(current.content, publishedText)) return true;
    await blogRepository.confirmPublishedRevision(
      post.id,
      published.contentRevision,
      current.revision,
    );
    return false;
  }

  private async toDTO(post: BlogPostRecord): Promise<BlogDetailsDTO> {
    return toBlogDetailsDTO(post, await this.isEditedSince(post));
  }
}

export const blogService = new BlogService();
