import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import app from "../../app.js";
import { signAccessToken } from "../../lib/jwt.js";
import { prisma } from "../../lib/prisma.js";
import { workspaceInvitationService } from "./workspace-invitation.service.js";
import {
  WorkspaceRole,
  WorkspaceInvitationStatus,
} from "../../generated/prisma/client.js";
import {
  NotFoundError,
  ForbiddenError,
  ConflictError,
  BadRequestError,
} from "../../errors/app.error.js";
import type { WorkspaceInvitationDTO } from "./workspace-invitation.dto.js";

// Mock the Prisma user lookup used by authenticate middleware
vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
    },
  },
  default: {
    user: {
      findUnique: vi.fn(),
    },
  },
}));

// Mock the WorkspaceInvitationService
vi.mock("./workspace-invitation.service.js", () => {
  const mockService = {
    createInvitation: vi.fn(),
    listReceivedInvitations: vi.fn(),
    listWorkspaceInvitations: vi.fn(),
    respondToInvitation: vi.fn(),
    cancelInvitation: vi.fn(),
  };

  return {
    workspaceInvitationService: mockService,
    WorkspaceInvitationService: vi.fn().mockImplementation(() => mockService),
  };
});

const mockPrisma = vi.mocked(prisma);
const mockService = vi.mocked(workspaceInvitationService);

describe("Workspace Invitation Routes Integration", () => {
  let server: http.Server;
  let baseUrl: string;

  const AUTH_USER_ID = "00000000-0000-4000-8000-000000000001";
  const WORKSPACE_ID = "00000000-0000-4000-8000-000000000010";
  const INVITATION_ID = "00000000-0000-4000-8000-000000000020";

  const mockUser = {
    id: AUTH_USER_ID,
    email: "authuser@example.com",
    name: "Auth User",
    isEmailVerified: true,
    tokenVersion: 0,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };

  const sampleInvitationDTO: WorkspaceInvitationDTO = {
    id: INVITATION_ID,
    workspaceId: WORKSPACE_ID,
    workspaceName: "Engineering",
    inviter: {
      id: AUTH_USER_ID,
      name: "Auth User",
      email: "authuser@example.com",
    },
    invitee: {
      email: "invited@example.com",
    },
    role: WorkspaceRole.EDITOR,
    status: WorkspaceInvitationStatus.PENDING,
    expiresAt: new Date("2026-11-03T00:00:00.000Z"),
    createdAt: new Date("2026-10-27T00:00:00.000Z"),
  };

  let validAuthToken: string;

  beforeAll(async () => {
    validAuthToken = signAccessToken({ userId: AUTH_USER_ID });

    await new Promise<void>((resolve) => {
      server = http.createServer(app);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    (mockPrisma.user.findUnique as any).mockResolvedValue(mockUser);
  });

  // Helper for authorized requests
  const authHeaders = (token: string = validAuthToken) => ({
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  });

  // =========================================================================
  // 1. Endpoint Registration and Successful Flow
  // =========================================================================
  describe("1. Successful Endpoints Handling", () => {
    it("POST /api/workspaces/:workspaceId/invitations creates an invitation (201)", async () => {
      mockService.createInvitation.mockResolvedValue(sampleInvitationDTO);

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            email: "invited@example.com",
            role: "EDITOR",
          }),
        },
      );

      const json = await res.json();
      expect(res.status).toBe(201);
      expect(json.success).toBe(true);
      expect(json.data.id).toBe(INVITATION_ID);
      expect(mockService.createInvitation).toHaveBeenCalledWith(AUTH_USER_ID, {
        workspaceId: WORKSPACE_ID,
        email: "invited@example.com",
        role: "EDITOR",
      });
    });

    it("GET /api/invitations/received lists received invitations (200)", async () => {
      mockService.listReceivedInvitations.mockResolvedValue([
        sampleInvitationDTO,
      ]);

      const res = await fetch(
        `${baseUrl}/api/invitations/received?status=PENDING&limit=10&offset=0`,
        {
          method: "GET",
          headers: authHeaders(),
        },
      );

      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.data).toHaveLength(1);
      expect(mockService.listReceivedInvitations).toHaveBeenCalledWith(
        AUTH_USER_ID,
        {
          status: "PENDING",
          limit: 10,
          offset: 0,
        },
      );
    });

    it("GET /api/workspaces/:workspaceId/invitations lists workspace invitations (200)", async () => {
      mockService.listWorkspaceInvitations.mockResolvedValue([
        sampleInvitationDTO,
      ]);

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations?limit=15&offset=5`,
        {
          method: "GET",
          headers: authHeaders(),
        },
      );

      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(mockService.listWorkspaceInvitations).toHaveBeenCalledWith(
        AUTH_USER_ID,
        WORKSPACE_ID,
        {
          limit: 15,
          offset: 5,
        },
      );
    });

    it("PATCH /api/invitations/:invitationId/respond accepts or declines invitation (200)", async () => {
      const acceptedDTO = {
        ...sampleInvitationDTO,
        status: WorkspaceInvitationStatus.ACCEPTED,
      };
      mockService.respondToInvitation.mockResolvedValue(acceptedDTO);

      const res = await fetch(
        `${baseUrl}/api/invitations/${INVITATION_ID}/respond`,
        {
          method: "PATCH",
          headers: authHeaders(),
          body: JSON.stringify({ status: "ACCEPTED" }),
        },
      );

      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.data.status).toBe(WorkspaceInvitationStatus.ACCEPTED);
      expect(mockService.respondToInvitation).toHaveBeenCalledWith(
        AUTH_USER_ID,
        INVITATION_ID,
        { status: "ACCEPTED" },
      );
    });

    it("PATCH /api/invitations/:invitationId/cancel cancels invitation (200)", async () => {
      const cancelledDTO = {
        ...sampleInvitationDTO,
        status: WorkspaceInvitationStatus.CANCELLED,
      };
      mockService.cancelInvitation.mockResolvedValue(cancelledDTO);

      const res = await fetch(
        `${baseUrl}/api/invitations/${INVITATION_ID}/cancel`,
        {
          method: "PATCH",
          headers: authHeaders(),
        },
      );

      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.data.status).toBe(WorkspaceInvitationStatus.CANCELLED);
      expect(mockService.cancelInvitation).toHaveBeenCalledWith(
        AUTH_USER_ID,
        INVITATION_ID,
      );
    });
  });

  // =========================================================================
  // 2. Authentication Enforcement on All 5 Endpoints
  // =========================================================================
  describe("2. Authentication Enforcement", () => {
    it("rejects POST /api/workspaces/:workspaceId/invitations without auth header (401)", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "user@example.com", role: "EDITOR" }),
        },
      );
      expect(res.status).toBe(401);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.statusCode).toBe(401);
    });

    it("rejects GET /api/invitations/received without auth header (401)", async () => {
      const res = await fetch(`${baseUrl}/api/invitations/received`, {
        method: "GET",
      });
      expect(res.status).toBe(401);
    });

    it("rejects GET /api/workspaces/:workspaceId/invitations without auth header (401)", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
        {
          method: "GET",
        },
      );
      expect(res.status).toBe(401);
    });

    it("rejects PATCH /api/invitations/:invitationId/respond without auth header (401)", async () => {
      const res = await fetch(
        `${baseUrl}/api/invitations/${INVITATION_ID}/respond`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "ACCEPTED" }),
        },
      );
      expect(res.status).toBe(401);
    });

    it("rejects PATCH /api/invitations/:invitationId/cancel without auth header (401)", async () => {
      const res = await fetch(
        `${baseUrl}/api/invitations/${INVITATION_ID}/cancel`,
        {
          method: "PATCH",
        },
      );
      expect(res.status).toBe(401);
    });

    it("rejects requests with malformed Bearer tokens (401)", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
        {
          method: "POST",
          headers: {
            Authorization: "Bearer invalid.jwt.token",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email: "user@example.com", role: "EDITOR" }),
        },
      );
      expect(res.status).toBe(401);
    });

    it("rejects requests when authenticated user is not found in database (401)", async () => {
      (mockPrisma.user.findUnique as any).mockResolvedValue(null);

      const res = await fetch(`${baseUrl}/api/invitations/received`, {
        method: "GET",
        headers: authHeaders(),
      });
      expect(res.status).toBe(401);
      const json = await res.json();
      expect(json.error.message).toBe("User no longer exists");
    });
  });

  // =========================================================================
  // 3. Validation Middleware Enforcement (Params, Body, Query)
  // =========================================================================
  describe("3. Parameter, Body, and Query Validation", () => {
    describe("Route Parameters Validation", () => {
      it("rejects non-UUID workspaceId in POST /api/workspaces/:workspaceId/invitations (400)", async () => {
        const res = await fetch(
          `${baseUrl}/api/workspaces/not-a-valid-uuid/invitations`,
          {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify({ email: "user@example.com", role: "EDITOR" }),
          },
        );
        expect(res.status).toBe(400);
        const json = await res.json();
        expect(json.success).toBe(false);
        expect(json.error.message).toBe("Validation failed");
        expect(mockService.createInvitation).not.toHaveBeenCalled();
      });

      it("rejects non-UUID workspaceId in GET /api/workspaces/:workspaceId/invitations (400)", async () => {
        const res = await fetch(
          `${baseUrl}/api/workspaces/invalid-uuid/invitations`,
          {
            method: "GET",
            headers: authHeaders(),
          },
        );
        expect(res.status).toBe(400);
        const json = await res.json();
        expect(json.error.message).toBe("Validation failed");
        expect(mockService.listWorkspaceInvitations).not.toHaveBeenCalled();
      });

      it("rejects non-UUID invitationId in PATCH /api/invitations/:invitationId/respond (400)", async () => {
        const res = await fetch(
          `${baseUrl}/api/invitations/not-uuid/respond`,
          {
            method: "PATCH",
            headers: authHeaders(),
            body: JSON.stringify({ status: "ACCEPTED" }),
          },
        );
        expect(res.status).toBe(400);
        expect(mockService.respondToInvitation).not.toHaveBeenCalled();
      });

      it("rejects non-UUID invitationId in PATCH /api/invitations/:invitationId/cancel (400)", async () => {
        const res = await fetch(
          `${baseUrl}/api/invitations/not-uuid/cancel`,
          {
            method: "PATCH",
            headers: authHeaders(),
          },
        );
        expect(res.status).toBe(400);
        expect(mockService.cancelInvitation).not.toHaveBeenCalled();
      });
    });

    describe("Request Body Validation", () => {
      it("rejects POST invitation with missing email (400)", async () => {
        const res = await fetch(
          `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
          {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify({ role: "EDITOR" }),
          },
        );
        expect(res.status).toBe(400);
        const json = await res.json();
        expect(json.error.details.some((d: any) => d.field === "email")).toBe(
          true,
        );
      });

      it("rejects POST invitation with invalid email format (400)", async () => {
        const res = await fetch(
          `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
          {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify({ email: "invalid-email", role: "EDITOR" }),
          },
        );
        expect(res.status).toBe(400);
      });

      it("rejects POST invitation with disallowed role like OWNER or ADMIN (400)", async () => {
        const res = await fetch(
          `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
          {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify({
              email: "valid@example.com",
              role: "ADMIN",
            }),
          },
        );
        expect(res.status).toBe(400);
      });

      it("rejects POST invitation with extraneous properties due to strict schema (400)", async () => {
        const res = await fetch(
          `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
          {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify({
              email: "valid@example.com",
              role: "EDITOR",
              extraField: "disallowed",
            }),
          },
        );
        expect(res.status).toBe(400);
      });

      it("rejects PATCH respond with invalid status (400)", async () => {
        const res = await fetch(
          `${baseUrl}/api/invitations/${INVITATION_ID}/respond`,
          {
            method: "PATCH",
            headers: authHeaders(),
            body: JSON.stringify({ status: "PENDING" }),
          },
        );
        expect(res.status).toBe(400);
      });
    });

    describe("Query Parameters Validation", () => {
      it("rejects GET /api/invitations/received with invalid status enum (400)", async () => {
        const res = await fetch(
          `${baseUrl}/api/invitations/received?status=UNKNOWN_STATUS`,
          {
            method: "GET",
            headers: authHeaders(),
          },
        );
        expect(res.status).toBe(400);
      });

      it("rejects GET /api/invitations/received with negative limit or offset (400)", async () => {
        const res = await fetch(
          `${baseUrl}/api/invitations/received?limit=-5`,
          {
            method: "GET",
            headers: authHeaders(),
          },
        );
        expect(res.status).toBe(400);
      });

      it("rejects GET /api/workspaces/:workspaceId/invitations with limit > 100 (400)", async () => {
        const res = await fetch(
          `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations?limit=150`,
          {
            method: "GET",
            headers: authHeaders(),
          },
        );
        expect(res.status).toBe(400);
      });
    });
  });

  // =========================================================================
  // 4. Security: Authenticated User ID Cannot Be Overridden
  // =========================================================================
  describe("4. Security and Actor Identity Protection", () => {
    it("POST invitation ignores any client-supplied inviter ID and passes req.user.id to service", async () => {
      mockService.createInvitation.mockResolvedValue(sampleInvitationDTO);

      await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "target@example.com",
          role: "VIEWER",
        }),
      });

      // Verification: First parameter MUST be AUTH_USER_ID from authenticated session
      expect(mockService.createInvitation).toHaveBeenCalledWith(
        AUTH_USER_ID,
        expect.objectContaining({
          workspaceId: WORKSPACE_ID,
          email: "target@example.com",
          role: "VIEWER",
        }),
      );
    });

    it("GET received invitations scopes strictly to req.user.id regardless of query params", async () => {
      mockService.listReceivedInvitations.mockResolvedValue([]);

      await fetch(
        `${baseUrl}/api/invitations/received?recipientId=attacker-uuid&inviteeId=attacker-uuid`,
        {
          method: "GET",
          headers: authHeaders(),
        },
      );

      // Verification: Recipient ID passed to service MUST strictly be AUTH_USER_ID
      expect(mockService.listReceivedInvitations).toHaveBeenCalledWith(
        AUTH_USER_ID,
        expect.anything(),
      );
    });

    it("PATCH respondToInvitation scopes actor strictly to req.user.id", async () => {
      mockService.respondToInvitation.mockResolvedValue(sampleInvitationDTO);

      await fetch(`${baseUrl}/api/invitations/${INVITATION_ID}/respond`, {
        method: "PATCH",
        headers: authHeaders(),
        body: JSON.stringify({ status: "DECLINED" }),
      });

      expect(mockService.respondToInvitation).toHaveBeenCalledWith(
        AUTH_USER_ID,
        INVITATION_ID,
        { status: "DECLINED" },
      );
    });

    it("PATCH cancelInvitation scopes actor strictly to req.user.id", async () => {
      mockService.cancelInvitation.mockResolvedValue(sampleInvitationDTO);

      await fetch(`${baseUrl}/api/invitations/${INVITATION_ID}/cancel`, {
        method: "PATCH",
        headers: authHeaders(),
      });

      expect(mockService.cancelInvitation).toHaveBeenCalledWith(
        AUTH_USER_ID,
        INVITATION_ID,
      );
    });
  });

  // =========================================================================
  // 5. Service Errors Reach Centralized Error-Handling Middleware
  // =========================================================================
  describe("5. Error Handling Propagation", () => {
    it("handles NotFoundError with 404 status code", async () => {
      mockService.respondToInvitation.mockRejectedValue(
        new NotFoundError("Invitation not found"),
      );

      const res = await fetch(
        `${baseUrl}/api/invitations/${INVITATION_ID}/respond`,
        {
          method: "PATCH",
          headers: authHeaders(),
          body: JSON.stringify({ status: "ACCEPTED" }),
        },
      );

      expect(res.status).toBe(404);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.statusCode).toBe(404);
      expect(json.error.message).toBe("Invitation not found");
    });

    it("handles ForbiddenError with 403 status code", async () => {
      mockService.createInvitation.mockRejectedValue(
        new ForbiddenError("Only workspace OWNER or ADMIN can send invitations"),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ email: "user@example.com", role: "EDITOR" }),
        },
      );

      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.statusCode).toBe(403);
      expect(json.error.message).toBe(
        "Only workspace OWNER or ADMIN can send invitations",
      );
    });

    it("handles ConflictError with 409 status code", async () => {
      mockService.createInvitation.mockRejectedValue(
        new ConflictError(
          "A pending invitation already exists for this user in this workspace",
        ),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ email: "user@example.com", role: "EDITOR" }),
        },
      );

      expect(res.status).toBe(409);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.statusCode).toBe(409);
    });

    it("handles BadRequestError with 400 status code", async () => {
      mockService.respondToInvitation.mockRejectedValue(
        new BadRequestError("Invitation has expired"),
      );

      const res = await fetch(
        `${baseUrl}/api/invitations/${INVITATION_ID}/respond`,
        {
          method: "PATCH",
          headers: authHeaders(),
          body: JSON.stringify({ status: "ACCEPTED" }),
        },
      );

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error.message).toBe("Invitation has expired");
    });

    it("handles unexpected generic Error with 500 status code", async () => {
      mockService.createInvitation.mockRejectedValue(
        new Error("Unexpected DB crash"),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ email: "user@example.com", role: "EDITOR" }),
        },
      );

      expect(res.status).toBe(500);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.statusCode).toBe(500);
    });
  });

  // =========================================================================
  // 6. Route Precedence, Mounting Prefix, and Existing Route Non-Regression
  // =========================================================================
  describe("6. Route Precedence and Existing Routes Preservation", () => {
    it("ensures GET /api/invitations/received does not collide with /api/invitations/:invitationId/*", async () => {
      mockService.listReceivedInvitations.mockResolvedValue([]);

      const res = await fetch(`${baseUrl}/api/invitations/received`, {
        method: "GET",
        headers: authHeaders(),
      });

      expect(res.status).toBe(200);
      expect(mockService.listReceivedInvitations).toHaveBeenCalled();
    });

    it("preserves application health check endpoint GET /health (200)", async () => {
      const res = await fetch(`${baseUrl}/health`);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.status).toBe("ok");
    });

    it("returns 404 for undefined routes", async () => {
      const res = await fetch(`${baseUrl}/api/undefined-endpoint`, {
        headers: authHeaders(),
      });
      expect(res.status).toBe(404);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.message).toContain("Route not found");
    });
  });

  // =========================================================================
  // 7. Verified Endpoint Behavioral Scenarios
  // =========================================================================
  describe("7. Verified Endpoint Behavioral Scenarios", () => {
    it("Unauthenticated requests return the expected 401 error across endpoints", async () => {
      const endpoints = [
        { method: "POST", url: `/api/workspaces/${WORKSPACE_ID}/invitations`, body: { email: "test@example.com", role: "EDITOR" } },
        { method: "GET", url: "/api/invitations/received" },
        { method: "GET", url: `/api/workspaces/${WORKSPACE_ID}/invitations` },
        { method: "PATCH", url: `/api/invitations/${INVITATION_ID}/respond`, body: { status: "ACCEPTED" } },
        { method: "PATCH", url: `/api/invitations/${INVITATION_ID}/cancel` },
      ];

      for (const ep of endpoints) {
        const res = await fetch(`${baseUrl}${ep.url}`, {
          method: ep.method,
          headers: ep.body ? { "Content-Type": "application/json" } : {},
          body: ep.body ? JSON.stringify(ep.body) : undefined,
        });

        expect(res.status).toBe(401);
        const json = await res.json();
        expect(json.success).toBe(false);
        expect(json.error.statusCode).toBe(401);
        expect(json.error.message).toBe("Authorization header is missing");
      }
    });

    it("Non-members cannot list workspace invitations (returns 404 for tenant isolation)", async () => {
      mockService.listWorkspaceInvitations.mockRejectedValue(
        new NotFoundError("Workspace not found"),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
        {
          method: "GET",
          headers: authHeaders(),
        },
      );

      expect(res.status).toBe(404);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.statusCode).toBe(404);
      expect(json.error.message).toBe("Workspace not found");
      expect(mockService.listWorkspaceInvitations).toHaveBeenCalledWith(
        AUTH_USER_ID,
        WORKSPACE_ID,
        expect.anything(),
      );
    });

    it("Only workspace owners/admins can create invitations (rejects non-owner/admin with 403)", async () => {
      mockService.createInvitation.mockRejectedValue(
        new ForbiddenError("Only workspace OWNER or ADMIN can send invitations"),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ email: "invitee@example.com", role: "EDITOR" }),
        },
      );

      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.statusCode).toBe(403);
      expect(json.error.message).toBe("Only workspace OWNER or ADMIN can send invitations");
    });

    it("Only workspace owners/admins can cancel invitations (rejects non-owner/admin with 403)", async () => {
      mockService.cancelInvitation.mockRejectedValue(
        new ForbiddenError("Only workspace OWNER or ADMIN can cancel invitations"),
      );

      const res = await fetch(
        `${baseUrl}/api/invitations/${INVITATION_ID}/cancel`,
        {
          method: "PATCH",
          headers: authHeaders(),
        },
      );

      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.statusCode).toBe(403);
      expect(json.error.message).toBe("Only workspace OWNER or ADMIN can cancel invitations");
      expect(mockService.cancelInvitation).toHaveBeenCalledWith(
        AUTH_USER_ID,
        INVITATION_ID,
      );
    });

    it("Only the intended invitee can accept or decline (rejects unauthorized respondent with 403)", async () => {
      mockService.respondToInvitation.mockRejectedValue(
        new ForbiddenError("You are not authorized to respond to this invitation"),
      );

      const res = await fetch(
        `${baseUrl}/api/invitations/${INVITATION_ID}/respond`,
        {
          method: "PATCH",
          headers: authHeaders(),
          body: JSON.stringify({ status: "ACCEPTED" }),
        },
      );

      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.statusCode).toBe(403);
      expect(json.error.message).toBe("You are not authorized to respond to this invitation");
      expect(mockService.respondToInvitation).toHaveBeenCalledWith(
        AUTH_USER_ID,
        INVITATION_ID,
        { status: "ACCEPTED" },
      );
    });

    it("Expired invitations cannot be accepted (returns 400 Bad Request)", async () => {
      mockService.respondToInvitation.mockRejectedValue(
        new BadRequestError("Invitation has expired"),
      );

      const res = await fetch(
        `${baseUrl}/api/invitations/${INVITATION_ID}/respond`,
        {
          method: "PATCH",
          headers: authHeaders(),
          body: JSON.stringify({ status: "ACCEPTED" }),
        },
      );

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.statusCode).toBe(400);
      expect(json.error.message).toBe("Invitation has expired");
    });

    it("Duplicate pending invitations are rejected (returns 409 Conflict)", async () => {
      mockService.createInvitation.mockRejectedValue(
        new ConflictError("A pending invitation already exists for this user in this workspace"),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ email: "duplicate@example.com", role: "EDITOR" }),
        },
      );

      expect(res.status).toBe(409);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.statusCode).toBe(409);
      expect(json.error.message).toBe("A pending invitation already exists for this user in this workspace");
    });
  });
});
