import type { Request, NextFunction } from "express";
import type { ValidatedResponse } from "../../middleware/validate.middleware.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import type { BlogDetailsDTO } from "./blog.dto.js";
import { blogService } from "./blog.service.js";
import type {
  BlogParamsInput,
  PublicPostParamsInput,
  UpdateBlogInput,
} from "./blog.validator.js";

type BlogResponse = ValidatedResponse<{ params: BlogParamsInput; body: UpdateBlogInput }>;

/** Every signed-in endpoint answers 200 with the post's details as they are now. */
function handler(
  action: (
    params: BlogParamsInput,
    userId: string,
    body: UpdateBlogInput,
  ) => Promise<BlogDetailsDTO>,
) {
  return async (req: Request, res: BlogResponse, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }
      sendSuccess(res, await action(res.locals.params, req.user.id, res.locals.body), 200);
    } catch (error) {
      next(error);
    }
  };
}

export const blogController = {
  getDetails: handler(({ workspaceId, documentId }, userId) =>
    blogService.getDetails(workspaceId, documentId, userId),
  ),
  updateDetails: handler(({ workspaceId, documentId }, userId, body) =>
    blogService.updateDetails(workspaceId, documentId, userId, body),
  ),
  requestPublish: handler(({ workspaceId, documentId }, userId) =>
    blogService.requestPublish(workspaceId, documentId, userId),
  ),
  withdrawRequest: handler(({ workspaceId, documentId }, userId) =>
    blogService.withdrawRequest(workspaceId, documentId, userId),
  ),
  publish: handler(({ workspaceId, documentId }, userId) =>
    blogService.publish(workspaceId, documentId, userId),
  ),
  unpublish: handler(({ workspaceId, documentId }, userId) =>
    blogService.unpublish(workspaceId, documentId, userId),
  ),

  /** For readers without an account. */
  async getPublicPost(
    _req: Request,
    res: ValidatedResponse<{ params: PublicPostParamsInput }>,
    next: NextFunction,
  ): Promise<void> {
    try {
      const post = await blogService.getPublicPost(res.locals.params.slug);
      // Asked again on every visit, so an unpublished post is gone at once
      res.setHeader("Cache-Control", "no-cache");
      sendSuccess(res, post, 200);
    } catch (error) {
      next(error);
    }
  },
};
