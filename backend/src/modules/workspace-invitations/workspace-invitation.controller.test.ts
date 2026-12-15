import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";
import { WorkspaceInvitationController } from "./workspace-invitation.controller.js";
import type { WorkspaceInvitationService } from "./workspace-invitation.service.js";
import { BadRequestError, UnauthorizedError } from "../../errors/app.error.js";
import {
  WorkspaceRole,
  WorkspaceInvitationStatus,
} from "../../generated/prisma/client.js";
import type { WorkspaceInvitationDTO } from "./workspace-invitation.dto.js";

// Deterministic test fixtures
const ACTOR_USER_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000002";
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000010";
const INVITATION_ID = "00000000-0000-4000-8000-000000000020";

type MockWorkspaceInvitationService = {
  createInvitation: ReturnType<typeof vi.fn>;
  listReceivedInvitations: ReturnType<typeof vi.fn>;
  listWorkspaceInvitations: ReturnType<typeof vi.fn>;
  respondToInvitation: ReturnType<typeof vi.fn>;
  cancelInvitation: ReturnType<typeof vi.fn>;
};

function makeFakeInvitationDTO(
  overrides: Partial<WorkspaceInvitationDTO> = {},
): WorkspaceInvitationDTO {
  return {
    id: INVITATION_ID,
    workspaceId: WORKSPACE_ID,
    role: WorkspaceRole.EDITOR,
    status: WorkspaceInvitationStatus.PENDING,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    workspaceName: "Acme Corp",
    createdAt: new Date(),
    inviter: {
      id: ACTOR_USER_ID,
      name: "Alice",
      email: "alice@example.com",
    },
    invitee: {
      email: "bob@example.com",
    },
    ...overrides,
  };
}

function createMockRequest(overrides: Partial<Request> = {}): Request {
  return {
    user: {
      id: ACTOR_USER_ID,
      email: "alice@example.com",
      name: "Alice",
      isEmailVerified: true,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    },
    params: {},
    query: {},
    body: {},
    ...overrides,
  } as unknown as Request;
}

function createMockResponse(): Response {
  const res = {
    status: vi.fn(),
    json: vi.fn(),
    locals: {},
  } as unknown as Response;
  (res.status as ReturnType<typeof vi.fn>).mockReturnValue(res);
  (res.json as ReturnType<typeof vi.fn>).mockReturnValue(res);
  return res;
}

function createMockNext(): NextFunction {
  return vi.fn() as unknown as NextFunction;
}

describe("WorkspaceInvitationController", () => {
  let mockService: MockWorkspaceInvitationService;
  let controller: WorkspaceInvitationController;
  let req: Request;
  let res: Response;
  let next: NextFunction;

  beforeEach(() => {
    mockService = {
      createInvitation: vi.fn(),
      listReceivedInvitations: vi.fn(),
      listWorkspaceInvitations: vi.fn(),
      respondToInvitation: vi.fn(),
      cancelInvitation: vi.fn(),
    };

    controller = new WorkspaceInvitationController(
      mockService as unknown as WorkspaceInvitationService,
    );

    req = createMockRequest();
    res = createMockResponse();
    next = createMockNext();
  });

  describe("constructor", () => {
    it("instantiates with default workspaceInvitationService singleton when no service is provided", () => {
      const defaultController = new WorkspaceInvitationController();
      expect(defaultController).toBeInstanceOf(WorkspaceInvitationController);
    });
  });

  describe("createInvitation", () => {
    it("calls service with authenticated user ID, route workspaceId, and body, returning HTTP 201", async () => {
      req.params = { workspaceId: WORKSPACE_ID };
      req.body = { email: "bob@example.com", role: WorkspaceRole.EDITOR };

      const fakeInvitation = makeFakeInvitationDTO();
      mockService.createInvitation.mockResolvedValue(fakeInvitation);

      await controller.createInvitation(req, res, next);

      expect(mockService.createInvitation).toHaveBeenCalledTimes(1);
      expect(mockService.createInvitation).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        {
          workspaceId: WORKSPACE_ID,
          email: "bob@example.com",
          role: WorkspaceRole.EDITOR,
        },
      );
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: fakeInvitation,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("prefers validated inputs from res.locals if set by validation middleware", async () => {
      res.locals.params = { workspaceId: WORKSPACE_ID };
      res.locals.body = {
        email: "bob@example.com",
        role: WorkspaceRole.VIEWER,
      };

      const fakeInvitation = makeFakeInvitationDTO({
        role: WorkspaceRole.VIEWER,
      });
      mockService.createInvitation.mockResolvedValue(fakeInvitation);

      await controller.createInvitation(req, res, next);

      expect(mockService.createInvitation).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        {
          workspaceId: WORKSPACE_ID,
          email: "bob@example.com",
          role: WorkspaceRole.VIEWER,
        },
      );
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it("security: ignores attacker-supplied actor/inviter ID in request body and uses authenticated user ID", async () => {
      req.params = { workspaceId: WORKSPACE_ID };
      req.body = {
        inviterId: "attacker-user-id",
        actorUserId: "attacker-user-id",
        email: "bob@example.com",
        role: WorkspaceRole.EDITOR,
      };

      const fakeInvitation = makeFakeInvitationDTO();
      mockService.createInvitation.mockResolvedValue(fakeInvitation);

      await controller.createInvitation(req, res, next);

      // Ensures the service was called with the authenticated ACTOR_USER_ID, not the attacker's ID
      expect(mockService.createInvitation).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        expect.objectContaining({
          workspaceId: WORKSPACE_ID,
          email: "bob@example.com",
          role: WorkspaceRole.EDITOR,
        }),
      );
    });

    it("forwards UnauthorizedError to next when req.user is missing", async () => {
      req = createMockRequest({ user: undefined });

      await controller.createInvitation(req, res, next);

      expect(mockService.createInvitation).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(error).toBeInstanceOf(UnauthorizedError);
      expect(error.message).toBe("User is not authenticated");
      expect(error.statusCode).toBe(401);
      expect(res.status).not.toHaveBeenCalled();
    });

    it("forwards BadRequestError to next when workspaceId parameter is missing", async () => {
      req.params = {};
      req.body = { email: "bob@example.com", role: WorkspaceRole.EDITOR };

      await controller.createInvitation(req, res, next);

      expect(mockService.createInvitation).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(error).toBeInstanceOf(BadRequestError);
      expect(error.message).toBe("Workspace ID is required");
    });

    it("forwards service errors to next", async () => {
      req.params = { workspaceId: WORKSPACE_ID };
      req.body = { email: "bob@example.com", role: WorkspaceRole.EDITOR };

      const serviceError = new Error("Workspace not found");
      mockService.createInvitation.mockRejectedValue(serviceError);

      await controller.createInvitation(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  describe("listReceivedInvitations", () => {
    it("calls service with authenticated recipient ID and query filters, returning HTTP 200", async () => {
      req.query = { status: WorkspaceInvitationStatus.PENDING, limit: "10" };

      const fakeInvitations = [makeFakeInvitationDTO()];
      mockService.listReceivedInvitations.mockResolvedValue(fakeInvitations);

      await controller.listReceivedInvitations(req, res, next);

      expect(mockService.listReceivedInvitations).toHaveBeenCalledTimes(1);
      expect(mockService.listReceivedInvitations).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        req.query,
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: fakeInvitations,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("prefers validated query from res.locals if present", async () => {
      res.locals.query = {
        status: WorkspaceInvitationStatus.PENDING,
        limit: 10,
        offset: 0,
      };

      const fakeInvitations = [makeFakeInvitationDTO()];
      mockService.listReceivedInvitations.mockResolvedValue(fakeInvitations);

      await controller.listReceivedInvitations(req, res, next);

      expect(mockService.listReceivedInvitations).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        res.locals.query,
      );
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("security: never accepts client-supplied inviteeId/recipientId and strictly queries by authenticated user ID", async () => {
      req.query = {
        inviteeId: "victim-user-id",
        recipientId: "victim-user-id",
      };

      mockService.listReceivedInvitations.mockResolvedValue([]);

      await controller.listReceivedInvitations(req, res, next);

      // Verifies the first argument is unconditionally the authenticated ACTOR_USER_ID
      expect(mockService.listReceivedInvitations).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        expect.anything(),
      );
    });

    it("forwards UnauthorizedError to next when req.user is missing", async () => {
      req = createMockRequest({ user: undefined });

      await controller.listReceivedInvitations(req, res, next);

      expect(mockService.listReceivedInvitations).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(error).toBeInstanceOf(UnauthorizedError);
      expect(error.message).toBe("User is not authenticated");
    });

    it("forwards service errors to next", async () => {
      const serviceError = new Error("Database error");
      mockService.listReceivedInvitations.mockRejectedValue(serviceError);

      await controller.listReceivedInvitations(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
    });
  });

  describe("listWorkspaceInvitations", () => {
    it("calls service with authenticated actor ID, workspaceId, and query filters, returning HTTP 200", async () => {
      req.params = { workspaceId: WORKSPACE_ID };
      req.query = { limit: "25", offset: "0" };

      const fakeInvitations = [makeFakeInvitationDTO()];
      mockService.listWorkspaceInvitations.mockResolvedValue(fakeInvitations);

      await controller.listWorkspaceInvitations(req, res, next);

      expect(mockService.listWorkspaceInvitations).toHaveBeenCalledTimes(1);
      expect(mockService.listWorkspaceInvitations).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        WORKSPACE_ID,
        req.query,
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: fakeInvitations,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("prefers validated params and query from res.locals", async () => {
      res.locals.params = { workspaceId: WORKSPACE_ID };
      res.locals.query = {
        status: WorkspaceInvitationStatus.ACCEPTED,
        limit: 5,
        offset: 0,
      };

      const fakeInvitations = [makeFakeInvitationDTO()];
      mockService.listWorkspaceInvitations.mockResolvedValue(fakeInvitations);

      await controller.listWorkspaceInvitations(req, res, next);

      expect(mockService.listWorkspaceInvitations).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        WORKSPACE_ID,
        res.locals.query,
      );
    });

    it("security: uses authenticated user ID as actor ID", async () => {
      req.params = { workspaceId: WORKSPACE_ID };
      req.query = { actorUserId: "tampered-user-id" };

      mockService.listWorkspaceInvitations.mockResolvedValue([]);

      await controller.listWorkspaceInvitations(req, res, next);

      expect(mockService.listWorkspaceInvitations).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        WORKSPACE_ID,
        expect.anything(),
      );
    });

    it("forwards UnauthorizedError to next when req.user is missing", async () => {
      req = createMockRequest({ user: undefined });

      await controller.listWorkspaceInvitations(req, res, next);

      expect(mockService.listWorkspaceInvitations).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(error).toBeInstanceOf(UnauthorizedError);
    });

    it("forwards BadRequestError to next when workspaceId parameter is missing", async () => {
      req.params = {};

      await controller.listWorkspaceInvitations(req, res, next);

      expect(mockService.listWorkspaceInvitations).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(error).toBeInstanceOf(BadRequestError);
      expect(error.message).toBe("Workspace ID is required");
    });

    it("forwards service errors to next", async () => {
      req.params = { workspaceId: WORKSPACE_ID };
      const serviceError = new Error("Workspace not found");
      mockService.listWorkspaceInvitations.mockRejectedValue(serviceError);

      await controller.listWorkspaceInvitations(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
    });
  });

  describe("respondToInvitation", () => {
    it("calls service with authenticated user ID, invitationId, and status input, returning HTTP 200", async () => {
      req.params = { invitationId: INVITATION_ID };
      req.body = { status: WorkspaceInvitationStatus.ACCEPTED };

      const fakeInvitation = makeFakeInvitationDTO({
        status: WorkspaceInvitationStatus.ACCEPTED,
      });
      mockService.respondToInvitation.mockResolvedValue(fakeInvitation);

      await controller.respondToInvitation(req, res, next);

      expect(mockService.respondToInvitation).toHaveBeenCalledTimes(1);
      expect(mockService.respondToInvitation).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        INVITATION_ID,
        { status: WorkspaceInvitationStatus.ACCEPTED },
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: fakeInvitation,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("supports :id route parameter convention", async () => {
      req.params = { id: INVITATION_ID };
      req.body = { status: WorkspaceInvitationStatus.DECLINED };

      const fakeInvitation = makeFakeInvitationDTO({
        status: WorkspaceInvitationStatus.DECLINED,
      });
      mockService.respondToInvitation.mockResolvedValue(fakeInvitation);

      await controller.respondToInvitation(req, res, next);

      expect(mockService.respondToInvitation).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        INVITATION_ID,
        { status: WorkspaceInvitationStatus.DECLINED },
      );
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("prefers validated inputs from res.locals", async () => {
      res.locals.params = { invitationId: INVITATION_ID };
      res.locals.body = { status: WorkspaceInvitationStatus.ACCEPTED };

      const fakeInvitation = makeFakeInvitationDTO({
        status: WorkspaceInvitationStatus.ACCEPTED,
      });
      mockService.respondToInvitation.mockResolvedValue(fakeInvitation);

      await controller.respondToInvitation(req, res, next);

      expect(mockService.respondToInvitation).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        INVITATION_ID,
        { status: WorkspaceInvitationStatus.ACCEPTED },
      );
    });

    it("security: uses authenticated user ID as responding user regardless of body contents", async () => {
      req.params = { invitationId: INVITATION_ID };
      req.body = {
        status: WorkspaceInvitationStatus.ACCEPTED,
        userId: "attacker-user-id",
        actorUserId: "attacker-user-id",
      };

      mockService.respondToInvitation.mockResolvedValue(
        makeFakeInvitationDTO(),
      );

      await controller.respondToInvitation(req, res, next);

      expect(mockService.respondToInvitation).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        INVITATION_ID,
        expect.anything(),
      );
    });

    it("forwards UnauthorizedError to next when req.user is missing", async () => {
      req = createMockRequest({ user: undefined });

      await controller.respondToInvitation(req, res, next);

      expect(mockService.respondToInvitation).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(error).toBeInstanceOf(UnauthorizedError);
    });

    it("forwards BadRequestError to next when invitationId parameter is missing", async () => {
      req.params = {};
      req.body = { status: WorkspaceInvitationStatus.ACCEPTED };

      await controller.respondToInvitation(req, res, next);

      expect(mockService.respondToInvitation).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(error).toBeInstanceOf(BadRequestError);
      expect(error.message).toBe("Invitation ID is required");
    });

    it("forwards service errors to next", async () => {
      req.params = { invitationId: INVITATION_ID };
      req.body = { status: WorkspaceInvitationStatus.ACCEPTED };

      const serviceError = new Error("Invitation not found");
      mockService.respondToInvitation.mockRejectedValue(serviceError);

      await controller.respondToInvitation(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
    });
  });

  describe("cancelInvitation", () => {
    it("calls service with authenticated user ID and invitationId, returning HTTP 200", async () => {
      req.params = { invitationId: INVITATION_ID };

      const fakeInvitation = makeFakeInvitationDTO({
        status: WorkspaceInvitationStatus.CANCELLED,
      });
      mockService.cancelInvitation.mockResolvedValue(fakeInvitation);

      await controller.cancelInvitation(req, res, next);

      expect(mockService.cancelInvitation).toHaveBeenCalledTimes(1);
      expect(mockService.cancelInvitation).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        INVITATION_ID,
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: fakeInvitation,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("supports :id route parameter convention", async () => {
      req.params = { id: INVITATION_ID };

      const fakeInvitation = makeFakeInvitationDTO({
        status: WorkspaceInvitationStatus.CANCELLED,
      });
      mockService.cancelInvitation.mockResolvedValue(fakeInvitation);

      await controller.cancelInvitation(req, res, next);

      expect(mockService.cancelInvitation).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        INVITATION_ID,
      );
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("prefers validated params from res.locals", async () => {
      res.locals.params = { invitationId: INVITATION_ID };

      const fakeInvitation = makeFakeInvitationDTO({
        status: WorkspaceInvitationStatus.CANCELLED,
      });
      mockService.cancelInvitation.mockResolvedValue(fakeInvitation);

      await controller.cancelInvitation(req, res, next);

      expect(mockService.cancelInvitation).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        INVITATION_ID,
      );
    });

    it("security: uses authenticated user ID as cancelling actor regardless of query or body", async () => {
      req.params = { invitationId: INVITATION_ID };
      req.body = { actorUserId: "attacker-user-id" };
      req.query = { actorUserId: "attacker-user-id" };

      mockService.cancelInvitation.mockResolvedValue(makeFakeInvitationDTO());

      await controller.cancelInvitation(req, res, next);

      expect(mockService.cancelInvitation).toHaveBeenCalledWith(
        ACTOR_USER_ID,
        INVITATION_ID,
      );
    });

    it("forwards UnauthorizedError to next when req.user is missing", async () => {
      req = createMockRequest({ user: undefined });

      await controller.cancelInvitation(req, res, next);

      expect(mockService.cancelInvitation).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(error).toBeInstanceOf(UnauthorizedError);
    });

    it("forwards BadRequestError to next when invitationId parameter is missing", async () => {
      req.params = {};

      await controller.cancelInvitation(req, res, next);

      expect(mockService.cancelInvitation).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(error).toBeInstanceOf(BadRequestError);
      expect(error.message).toBe("Invitation ID is required");
    });

    it("forwards service errors to next", async () => {
      req.params = { invitationId: INVITATION_ID };

      const serviceError = new Error("Cannot cancel an expired invitation");
      mockService.cancelInvitation.mockRejectedValue(serviceError);

      await controller.cancelInvitation(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
    });
  });
});
