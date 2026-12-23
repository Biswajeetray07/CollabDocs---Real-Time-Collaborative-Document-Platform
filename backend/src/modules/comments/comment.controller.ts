import type { Request, Response, NextFunction } from "express";
import { commentService, CommentService } from "./comment.service.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import type {
  CreateCommentInput,
  GetCommentsQuery,
  GetOpenThreadsQuery,
  GetResolvedThreadsQuery,
  ResolveCommentInput,
  UpdateCommentInput,
} from "./comment.validator.js";

export class CommentController {
  constructor(private readonly service: CommentService = commentService) {}

  create = async (
    req: Request<Record<string, unknown>, unknown, CreateCommentInput>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const comment = await this.service.createComment(req.user.id, req.body);

      sendSuccess(res, comment, 201);
    } catch (error) {
      next(error);
    }
  };

  list = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const query = res.locals.query as GetCommentsQuery;
      const comments = await this.service.getComments(req.user.id, query);

      sendSuccess(res, comments, 200);
    } catch (error) {
      next(error);
    }
  };

  listOpenThreads = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const query = res.locals.query as GetOpenThreadsQuery;
      const threads = await this.service.getOpenThreads(req.user.id, query);

      sendSuccess(res, threads, 200);
    } catch (error) {
      next(error);
    }
  };

  listResolvedThreads = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const query = res.locals.query as GetResolvedThreadsQuery;
      const page = await this.service.getResolvedThreads(req.user.id, query);

      sendSuccess(res, page, 200);
    } catch (error) {
      next(error);
    }
  };

  resolve = async (
    req: Request<{ id: string }, unknown, ResolveCommentInput>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const comment = await this.service.resolveComment(req.params.id, req.user.id, req.body);

      sendSuccess(res, comment, 200);
    } catch (error) {
      next(error);
    }
  };

  update = async (
    req: Request<{ id: string }, unknown, UpdateCommentInput>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { id } = req.params;
      const comment = await this.service.updateComment(
        id,
        req.user.id,
        req.body,
      );

      sendSuccess(res, comment, 200);
    } catch (error) {
      next(error);
    }
  };

  delete = async (
    req: Request<{ id: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { id } = req.params;
      const result = await this.service.deleteComment(id, req.user.id);

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const commentController = new CommentController();
