import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "../../lib/prisma.js";
import { MembershipService } from "./membership.service.js";
import { membershipRepository } from "./membership.repository.js";
import { workspaceRepository } from "../workspace/workspace.repository.js";
import { notificationService } from "../notifications/notification.service.js";
import { documentAccessRepository } from "../document-access/document-access.repository.js";
import { membershipSocketEmitter } from "./membership.socket-emitter.js";
import { notificationSocketEmitter } from "../notifications/notification.socket-emitter.js";
import { InternalNotificationValidationError } from "../notifications/notification.dto.js";
import { logger } from "../../lib/logger.js";
import { WorkspaceRole, NotificationEventType } from "../../generated/prisma/client.js";
import {
  NotFoundError,
  ForbiddenError,
  BadRequestError,
  ConflictError,
} from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// Mock dependencies
// ---------------------------------------------------------------------------
const fakeTx = { _isFakeTx: true };

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    $transaction: vi.fn(async (callback: any) => callback(fakeTx)),
  },
}));

vi.mock("./membership.repository.js", () => ({
  membershipRepository: {
    findMembership: vi.fn(),
    findWorkspaceMembers: vi.fn(),
    updateMembershipRole: vi.fn(),
    deleteMembership: vi.fn(),
    transferOwnership: vi.fn(),
    lockMembershipForUpdate: vi.fn(),
  },
}));

vi.mock("../workspace/workspace.repository.js", () => ({
  workspaceRepository: {
    findById: vi.fn(),
  },
}));

vi.mock("../notifications/notification.service.js", () => ({
  notificationService: {
    createNotification: vi.fn(),
  },
}));

vi.mock("../document-access/document-access.repository.js", () => ({
  documentAccessRepository: {
    deleteByUserAndWorkspace: vi.fn(),
  },
}));

vi.mock("./membership.socket-emitter.js", () => ({
  membershipSocketEmitter: {
    emitMembershipRevoked: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../notifications/notification.socket-emitter.js", () => ({
  notificationSocketEmitter: {
    emitNotificationsCreated: vi.fn(),
  },
}));

const mockMemberRepo = vi.mocked(membershipRepository);
const mockWorkspaceRepo = vi.mocked(workspaceRepository);
const mockNotifService = vi.mocked(notificationService);
const mockDocAccessRepo = vi.mocked(documentAccessRepository);
const mockMembershipEmitter = vi.mocked(membershipSocketEmitter);
const mockNotificationEmitter = vi.mocked(notificationSocketEmitter);
const mockPrisma = vi.mocked(prisma);

// ---------------------------------------------------------------------------
// Test fixtures & factories
// ---------------------------------------------------------------------------
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
const OWNER_USER_ID = "00000000-0000-4000-8000-000000000002";
const ADMIN_USER_ID = "00000000-0000-4000-8000-000000000003";
const TARGET_USER_ID = "00000000-0000-4000-8000-000000000004";
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000005";

const NOW = new Date("2026-01-01T00:00:00Z");

function makeMembershipRecord(
  userId: string,
  role: WorkspaceRole,
  overrides?: { id?: string; name?: string | null; email?: string },
) {
  return {
    id: overrides?.id ?? `membership-${userId}`,
    workspaceId: WORKSPACE_ID,
    userId,
    role,
    createdAt: NOW,
    updatedAt: NOW,
    user: {
      id: userId,
      email: overrides?.email ?? `${userId}@test.com`,
      name: overrides && "name" in overrides ? (overrides.name ?? null) : `User ${userId}`,
    },
  };
}

describe("MembershipService", () => {
  let service: MembershipService;

  beforeEach(() => {
    vi.resetAllMocks();

    mockPrisma.$transaction.mockImplementation(
      async (callback: any) => callback(fakeTx),
    );

    service = new MembershipService();
    mockWorkspaceRepo.findById.mockResolvedValue({
      id: WORKSPACE_ID,
      name: "Engineering Org",
      createdAt: NOW,
      updatedAt: NOW,
    } as any);
    mockNotifService.createNotification.mockResolvedValue(null as any);
    mockDocAccessRepo.deleteByUserAndWorkspace.mockResolvedValue(0);
    mockMembershipEmitter.emitMembershipRevoked.mockResolvedValue(undefined);
  });

  // =========================================================================
  // listMembers
  // =========================================================================
  describe("listMembers()", () => {
    it("lists all members with correct public DTO shape when actor is an authorized member", async () => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(
        makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.VIEWER),
      );

      const rawMembers = [
        makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER, {
          email: "owner@test.com",
          name: "Owner User",
        }),
        makeMembershipRecord(ADMIN_USER_ID, WorkspaceRole.ADMIN, {
          email: "admin@test.com",
          name: "Admin User",
        }),
        makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.VIEWER, {
          email: "viewer@test.com",
          name: "Viewer User",
        }),
      ];
      mockMemberRepo.findWorkspaceMembers.mockResolvedValueOnce(rawMembers);

      const result = await service.listMembers(OTHER_USER_ID, WORKSPACE_ID);

      expect(mockMemberRepo.findMembership).toHaveBeenCalledWith(
        WORKSPACE_ID,
        OTHER_USER_ID,
      );
      expect(mockMemberRepo.findWorkspaceMembers).toHaveBeenCalledWith(
        WORKSPACE_ID,
      );

      expect(result).toHaveLength(3);
      expect(result[0]).toEqual({
        id: `membership-${OWNER_USER_ID}`,
        userId: OWNER_USER_ID,
        email: "owner@test.com",
        name: "Owner User",
        role: WorkspaceRole.OWNER,
        joinedAt: NOW,
      });
      expect(result[1]).toEqual({
        id: `membership-${ADMIN_USER_ID}`,
        userId: ADMIN_USER_ID,
        email: "admin@test.com",
        name: "Admin User",
        role: WorkspaceRole.ADMIN,
        joinedAt: NOW,
      });
      expect(result[2]).toEqual({
        id: `membership-${OTHER_USER_ID}`,
        userId: OTHER_USER_ID,
        email: "viewer@test.com",
        name: "Viewer User",
        role: WorkspaceRole.VIEWER,
        joinedAt: NOW,
      });
    });

    it("throws NotFoundError when actor is not a member (anti-enumeration)", async () => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(null);

      await expect(
        service.listMembers(OTHER_USER_ID, WORKSPACE_ID),
      ).rejects.toThrow(NotFoundError);

      // Verify anti-enumeration: does not fetch workspace members if caller is unauthorized
      expect(mockMemberRepo.findWorkspaceMembers).not.toHaveBeenCalled();
    });

    it("correctly handles members with null names in their user profile", async () => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(
        makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER),
      );

      const rawMembers = [
        makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR, {
          name: null,
          email: "noname@test.com",
        }),
      ];
      mockMemberRepo.findWorkspaceMembers.mockResolvedValueOnce(rawMembers);

      const result = await service.listMembers(OWNER_USER_ID, WORKSPACE_ID);

      expect(result).toHaveLength(1);
      expect(result[0].name).toBeNull();
      expect(result[0].email).toBe("noname@test.com");
    });
  });

  // =========================================================================
  // changeMemberRole
  // =========================================================================
  describe("changeMemberRole()", () => {
    it("emits WORKSPACE_ROLE_CHANGED with same tx and previousRole when OWNER changes a member's role", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER));

      const updatedRecord = makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR);
      mockMemberRepo.updateMembershipRole.mockResolvedValue(updatedRecord);

      const result = await service.changeMemberRole(
        OWNER_USER_ID,
        WORKSPACE_ID,
        TARGET_USER_ID,
        { role: WorkspaceRole.EDITOR },
      );

      // Verify repository mutation received the transaction client and expectedCurrentRole
      expect(mockMemberRepo.updateMembershipRole).toHaveBeenCalledWith(
        `membership-${TARGET_USER_ID}`,
        WorkspaceRole.EDITOR,
        WorkspaceRole.VIEWER,
        fakeTx,
      );

      // Verify notification was created with the same transaction client
      expect(mockNotifService.createNotification).toHaveBeenCalledWith(
        fakeTx,
        {
          eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
          recipientId: TARGET_USER_ID,
          actorId: OWNER_USER_ID,
          workspaceId: WORKSPACE_ID,
          data: {
            workspaceName: "Engineering Org",
            role: WorkspaceRole.EDITOR,
            previousRole: WorkspaceRole.VIEWER,
          },
        },
      );

      expect(result.role).toBe(WorkspaceRole.EDITOR);
    });

    it("treats setting identical role as a no-op (no write, no notification)", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR));

      const result = await service.changeMemberRole(
        OWNER_USER_ID,
        WORKSPACE_ID,
        TARGET_USER_ID,
        { role: WorkspaceRole.EDITOR },
      );

      expect(result.role).toBe(WorkspaceRole.EDITOR);
      expect(mockMemberRepo.updateMembershipRole).not.toHaveBeenCalled();
      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });

    it("rolls back the transaction if notification creation fails", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER));

      mockMemberRepo.updateMembershipRole.mockResolvedValue(
        makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.ADMIN),
      );

      mockNotifService.createNotification.mockRejectedValueOnce(
        new Error("Notification DB insert timeout"),
      );

      await expect(
        service.changeMemberRole(
          OWNER_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.ADMIN },
        ),
      ).rejects.toThrow("Notification DB insert timeout");
    });

    it("does not emit notification if optimistic updateMembershipRole fails (e.g. concurrent role change)", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER));

      mockMemberRepo.updateMembershipRole.mockRejectedValueOnce(
        new ConflictError("Membership role was updated concurrently"),
      );

      await expect(
        service.changeMemberRole(
          OWNER_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.EDITOR },
        ),
      ).rejects.toThrow(ConflictError);

      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });

    it("rejects attempt to change own role", async () => {
      await expect(
        service.changeMemberRole(
          OWNER_USER_ID,
          WORKSPACE_ID,
          OWNER_USER_ID,
          { role: WorkspaceRole.ADMIN },
        ),
      ).rejects.toThrow(BadRequestError);
    });

    it("rejects assigning OWNER through changeMemberRole", async () => {
      await expect(
        service.changeMemberRole(
          OWNER_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.OWNER },
        ),
      ).rejects.toThrow(BadRequestError);
    });

    it("rejects ADMIN attempting to modify another ADMIN", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(ADMIN_USER_ID, WorkspaceRole.ADMIN))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.ADMIN));

      await expect(
        service.changeMemberRole(
          ADMIN_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.EDITOR },
        ),
      ).rejects.toThrow(ForbiddenError);
    });

    it("rejects ADMIN attempting to promote someone to ADMIN", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(ADMIN_USER_ID, WorkspaceRole.ADMIN))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR));

      await expect(
        service.changeMemberRole(
          ADMIN_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.ADMIN },
        ),
      ).rejects.toThrow(ForbiddenError);
    });

    it("rejects EDITOR attempting to change any role", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.EDITOR))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER));

      await expect(
        service.changeMemberRole(
          OTHER_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.EDITOR },
        ),
      ).rejects.toThrow(ForbiddenError);
    });

    it("throws NotFoundError and rolls back if workspaceRepo.findById returns null during changeMemberRole", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER));

      mockMemberRepo.updateMembershipRole.mockResolvedValue(
        makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR),
      );
      mockWorkspaceRepo.findById.mockResolvedValueOnce(null);

      await expect(
        service.changeMemberRole(
          OWNER_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.EDITOR },
        ),
      ).rejects.toThrow(NotFoundError);

      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when actor is not a member of the workspace during changeMemberRole", async () => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(null);

      await expect(
        service.changeMemberRole(
          OTHER_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.EDITOR },
        ),
      ).rejects.toThrow(NotFoundError);

      expect(mockMemberRepo.updateMembershipRole).not.toHaveBeenCalled();
      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when target user is not found in the workspace during changeMemberRole", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(null);

      await expect(
        service.changeMemberRole(
          OWNER_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.EDITOR },
        ),
      ).rejects.toThrow(NotFoundError);

      expect(mockMemberRepo.updateMembershipRole).not.toHaveBeenCalled();
      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });

    it("rejects modifying the workspace owner's role through changeMemberRole", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.OWNER));

      await expect(
        service.changeMemberRole(
          OWNER_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.ADMIN },
        ),
      ).rejects.toThrow(BadRequestError);

      expect(mockMemberRepo.updateMembershipRole).not.toHaveBeenCalled();
      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });

    it("allows ADMIN to toggle an EDITOR to VIEWER with proper transaction and notification", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(ADMIN_USER_ID, WorkspaceRole.ADMIN))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR));

      const updatedRecord = makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER);
      mockMemberRepo.updateMembershipRole.mockResolvedValue(updatedRecord);

      const result = await service.changeMemberRole(
        ADMIN_USER_ID,
        WORKSPACE_ID,
        TARGET_USER_ID,
        { role: WorkspaceRole.VIEWER },
      );

      expect(mockMemberRepo.updateMembershipRole).toHaveBeenCalledWith(
        `membership-${TARGET_USER_ID}`,
        WorkspaceRole.VIEWER,
        WorkspaceRole.EDITOR,
        fakeTx,
      );

      expect(mockNotifService.createNotification).toHaveBeenCalledWith(
        fakeTx,
        {
          eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
          recipientId: TARGET_USER_ID,
          actorId: ADMIN_USER_ID,
          workspaceId: WORKSPACE_ID,
          data: {
            workspaceName: "Engineering Org",
            role: WorkspaceRole.VIEWER,
            previousRole: WorkspaceRole.EDITOR,
          },
        },
      );

      expect(result.role).toBe(WorkspaceRole.VIEWER);
    });

    it("allows ADMIN to toggle a VIEWER to EDITOR with proper transaction and notification", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(ADMIN_USER_ID, WorkspaceRole.ADMIN))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER));

      const updatedRecord = makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR);
      mockMemberRepo.updateMembershipRole.mockResolvedValue(updatedRecord);

      const result = await service.changeMemberRole(
        ADMIN_USER_ID,
        WORKSPACE_ID,
        TARGET_USER_ID,
        { role: WorkspaceRole.EDITOR },
      );

      expect(mockMemberRepo.updateMembershipRole).toHaveBeenCalledWith(
        `membership-${TARGET_USER_ID}`,
        WorkspaceRole.EDITOR,
        WorkspaceRole.VIEWER,
        fakeTx,
      );

      expect(result.role).toBe(WorkspaceRole.EDITOR);
    });

    it("rejects VIEWER attempting to change any role with ForbiddenError", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.VIEWER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER));

      await expect(
        service.changeMemberRole(
          OTHER_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.EDITOR },
        ),
      ).rejects.toThrow(ForbiddenError);

      expect(mockMemberRepo.updateMembershipRole).not.toHaveBeenCalled();
      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // removeMember
  // =========================================================================
  describe("removeMember()", () => {
    it("rejects self-removal attempt with BadRequestError", async () => {
      await expect(
        service.removeMember(OWNER_USER_ID, WORKSPACE_ID, OWNER_USER_ID),
      ).rejects.toThrow(BadRequestError);

      expect(mockMemberRepo.findMembership).not.toHaveBeenCalled();
      expect(mockMemberRepo.deleteMembership).not.toHaveBeenCalled();
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("locks the target membership row before deleting overrides and the membership (AUTHZ-02 lock order)", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR));
      mockMemberRepo.deleteMembership.mockResolvedValueOnce({ success: true } as any);

      await service.removeMember(OWNER_USER_ID, WORKSPACE_ID, TARGET_USER_ID);

      expect(mockMemberRepo.lockMembershipForUpdate).toHaveBeenCalledWith(
        WORKSPACE_ID,
        TARGET_USER_ID,
        fakeTx,
      );
      const lockedAt = mockMemberRepo.lockMembershipForUpdate.mock.invocationCallOrder[0];
      expect(lockedAt).toBeLessThan(
        mockDocAccessRepo.deleteByUserAndWorkspace.mock.invocationCallOrder[0],
      );
      expect(lockedAt).toBeLessThan(mockMemberRepo.deleteMembership.mock.invocationCallOrder[0]);
    });

    it("throws NotFoundError when actor is not a workspace member", async () => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(null);

      await expect(
        service.removeMember(OTHER_USER_ID, WORKSPACE_ID, TARGET_USER_ID),
      ).rejects.toThrow(NotFoundError);

      expect(mockMemberRepo.deleteMembership).not.toHaveBeenCalled();
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when target user is not in the workspace", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(null);

      await expect(
        service.removeMember(OWNER_USER_ID, WORKSPACE_ID, TARGET_USER_ID),
      ).rejects.toThrow(NotFoundError);

      expect(mockMemberRepo.deleteMembership).not.toHaveBeenCalled();
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("rejects removing the workspace OWNER with BadRequestError", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(ADMIN_USER_ID, WorkspaceRole.ADMIN))
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER));

      await expect(
        service.removeMember(ADMIN_USER_ID, WORKSPACE_ID, OWNER_USER_ID),
      ).rejects.toThrow(BadRequestError);

      expect(mockMemberRepo.deleteMembership).not.toHaveBeenCalled();
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("allows OWNER to remove an ADMIN", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(ADMIN_USER_ID, WorkspaceRole.ADMIN));

      mockMemberRepo.deleteMembership.mockResolvedValueOnce({ success: true } as any);

      const result = await service.removeMember(OWNER_USER_ID, WORKSPACE_ID, ADMIN_USER_ID);

      expect(mockDocAccessRepo.deleteByUserAndWorkspace).toHaveBeenCalledWith(
        WORKSPACE_ID,
        ADMIN_USER_ID,
        fakeTx,
      );
      expect(mockMemberRepo.deleteMembership).toHaveBeenCalledWith(
        `membership-${ADMIN_USER_ID}`,
        WorkspaceRole.ADMIN,
        fakeTx,
      );
      expect(result).toEqual({ message: "Member removed successfully" });
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledTimes(1);
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledWith(
        ADMIN_USER_ID,
        WORKSPACE_ID,
        "REMOVED",
      );
    });

    it("allows OWNER to remove an EDITOR or VIEWER", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR));

      mockMemberRepo.deleteMembership.mockResolvedValueOnce({ success: true } as any);

      const result = await service.removeMember(OWNER_USER_ID, WORKSPACE_ID, TARGET_USER_ID);

      expect(mockDocAccessRepo.deleteByUserAndWorkspace).toHaveBeenCalledWith(
        WORKSPACE_ID,
        TARGET_USER_ID,
        fakeTx,
      );
      expect(mockMemberRepo.deleteMembership).toHaveBeenCalledWith(
        `membership-${TARGET_USER_ID}`,
        WorkspaceRole.EDITOR,
        fakeTx,
      );
      expect(result).toEqual({ message: "Member removed successfully" });
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledTimes(1);
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledWith(
        TARGET_USER_ID,
        WORKSPACE_ID,
        "REMOVED",
      );
    });

    it("allows ADMIN to remove an EDITOR or VIEWER", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(ADMIN_USER_ID, WorkspaceRole.ADMIN))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER));

      mockMemberRepo.deleteMembership.mockResolvedValueOnce({ success: true } as any);

      const result = await service.removeMember(ADMIN_USER_ID, WORKSPACE_ID, TARGET_USER_ID);

      expect(mockDocAccessRepo.deleteByUserAndWorkspace).toHaveBeenCalledWith(
        WORKSPACE_ID,
        TARGET_USER_ID,
        fakeTx,
      );
      expect(mockMemberRepo.deleteMembership).toHaveBeenCalledWith(
        `membership-${TARGET_USER_ID}`,
        WorkspaceRole.VIEWER,
        fakeTx,
      );
      expect(result).toEqual({ message: "Member removed successfully" });
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledTimes(1);
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledWith(
        TARGET_USER_ID,
        WORKSPACE_ID,
        "REMOVED",
      );
    });

    it("atomically cleans up document access overrides for the target user in the specified workspace", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR));

      mockMemberRepo.deleteMembership.mockResolvedValueOnce({ success: true } as any);
      mockDocAccessRepo.deleteByUserAndWorkspace.mockResolvedValueOnce(3);

      await service.removeMember(OWNER_USER_ID, WORKSPACE_ID, TARGET_USER_ID);

      expect(mockDocAccessRepo.deleteByUserAndWorkspace).toHaveBeenCalledWith(
        WORKSPACE_ID,
        TARGET_USER_ID,
        fakeTx,
      );
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledWith(
        TARGET_USER_ID,
        WORKSPACE_ID,
        "REMOVED",
      );
    });

    it("propagates error and aborts transaction if deleteByUserAndWorkspace fails", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR));

      mockDocAccessRepo.deleteByUserAndWorkspace.mockRejectedValueOnce(
        new Error("Document access override cleanup failed"),
      );

      await expect(
        service.removeMember(OWNER_USER_ID, WORKSPACE_ID, TARGET_USER_ID),
      ).rejects.toThrow("Document access override cleanup failed");

      expect(mockMemberRepo.deleteMembership).not.toHaveBeenCalled();
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("rejects ADMIN attempting to remove another ADMIN with ForbiddenError", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(ADMIN_USER_ID, WorkspaceRole.ADMIN))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.ADMIN));

      await expect(
        service.removeMember(ADMIN_USER_ID, WORKSPACE_ID, TARGET_USER_ID),
      ).rejects.toThrow(ForbiddenError);

      expect(mockMemberRepo.deleteMembership).not.toHaveBeenCalled();
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("rejects EDITOR attempting to remove any member with ForbiddenError", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.EDITOR))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER));

      await expect(
        service.removeMember(OTHER_USER_ID, WORKSPACE_ID, TARGET_USER_ID),
      ).rejects.toThrow(ForbiddenError);

      expect(mockMemberRepo.deleteMembership).not.toHaveBeenCalled();
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("rejects VIEWER attempting to remove any member with ForbiddenError", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.VIEWER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR));

      await expect(
        service.removeMember(OTHER_USER_ID, WORKSPACE_ID, TARGET_USER_ID),
      ).rejects.toThrow(ForbiddenError);

      expect(mockMemberRepo.deleteMembership).not.toHaveBeenCalled();
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("propagates ConflictError when target membership changed concurrently (optimistic lock)", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER));

      mockMemberRepo.deleteMembership.mockRejectedValueOnce(
        new ConflictError("Member state has changed concurrently. Operation aborted."),
      );

      await expect(
        service.removeMember(OWNER_USER_ID, WORKSPACE_ID, TARGET_USER_ID),
      ).rejects.toThrow(ConflictError);
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("propagates repository database failure when deleting membership", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER));

      mockMemberRepo.deleteMembership.mockRejectedValueOnce(
        new Error("Database connection failure"),
      );

      await expect(
        service.removeMember(OWNER_USER_ID, WORKSPACE_ID, TARGET_USER_ID),
      ).rejects.toThrow("Database connection failure");
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("does not fail membership removal if emitMembershipRevoked rejects with an error", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR));

      mockMemberRepo.deleteMembership.mockResolvedValueOnce({ success: true } as any);
      mockMembershipEmitter.emitMembershipRevoked.mockRejectedValueOnce(
        new Error("Socket cluster error"),
      );

      const result = await service.removeMember(
        OWNER_USER_ID,
        WORKSPACE_ID,
        TARGET_USER_ID,
      );

      expect(result).toEqual({ message: "Member removed successfully" });
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledWith(
        TARGET_USER_ID,
        WORKSPACE_ID,
        "REMOVED",
      );
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          targetUserId: TARGET_USER_ID,
          workspaceId: WORKSPACE_ID,
          actorUserId: OWNER_USER_ID,
        }),
        "Failed to emit workspace membership revoked event after member removal",
      );
    });

    it("does not fail membership removal if emitMembershipRevoked throws synchronously", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR));

      mockMemberRepo.deleteMembership.mockResolvedValueOnce({ success: true } as any);
      mockMembershipEmitter.emitMembershipRevoked.mockImplementationOnce(() => {
        throw new Error("Synchronous emitter exception");
      });

      const result = await service.removeMember(
        OWNER_USER_ID,
        WORKSPACE_ID,
        TARGET_USER_ID,
      );

      expect(result).toEqual({ message: "Member removed successfully" });
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledWith(
        TARGET_USER_ID,
        WORKSPACE_ID,
        "REMOVED",
      );
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          targetUserId: TARGET_USER_ID,
          workspaceId: WORKSPACE_ID,
          actorUserId: OWNER_USER_ID,
        }),
        "Failed to emit workspace membership revoked event after member removal",
      );
    });

    it("ensures emitMembershipRevoked is invoked strictly after the database transaction has committed", async () => {
      const executionSteps: string[] = [];

      mockPrisma.$transaction.mockImplementation(async (callback: any) => {
        executionSteps.push("transaction:start");
        const txResult = await callback(fakeTx);
        executionSteps.push("transaction:commit");
        return txResult;
      });

      mockMembershipEmitter.emitMembershipRevoked.mockImplementation(async () => {
        executionSteps.push("emitter:emitMembershipRevoked");
      });

      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR));

      mockMemberRepo.deleteMembership.mockImplementation(async () => {
        executionSteps.push("transaction:deleteMembership");
        return { success: true } as any;
      });

      const result = await service.removeMember(
        OWNER_USER_ID,
        WORKSPACE_ID,
        TARGET_USER_ID,
      );

      expect(result).toEqual({ message: "Member removed successfully" });
      expect(executionSteps).toEqual([
        "transaction:start",
        "transaction:deleteMembership",
        "transaction:commit",
        "emitter:emitMembershipRevoked",
      ]);
    });
  });

  // =========================================================================
  // transferOwnership
  // =========================================================================
  describe("transferOwnership()", () => {
    it("emits WORKSPACE_ROLE_CHANGED for new owner using same tx, without notifying actor", async () => {
      const ownerRecord = makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER, {
        id: "mem-owner",
      });
      const targetRecord = makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.ADMIN, {
        id: "mem-target",
      });
      const updatedTargetRecord = makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.OWNER, {
        id: "mem-target",
      });

      mockMemberRepo.findMembership
        .mockResolvedValueOnce(ownerRecord)
        .mockResolvedValueOnce(targetRecord);

      mockMemberRepo.transferOwnership.mockResolvedValue(updatedTargetRecord);

      const result = await service.transferOwnership(
        OWNER_USER_ID,
        WORKSPACE_ID,
        { userId: TARGET_USER_ID },
      );

      // Verify transferOwnership received transaction client and expectedTargetRole
      expect(mockMemberRepo.transferOwnership).toHaveBeenCalledWith(
        WORKSPACE_ID,
        "mem-owner",
        "mem-target",
        WorkspaceRole.ADMIN,
        fakeTx,
      );

      // Exactly ONE notification emitted (for the target becoming OWNER)
      expect(mockNotifService.createNotification).toHaveBeenCalledTimes(1);
      expect(mockNotifService.createNotification).toHaveBeenCalledWith(
        fakeTx,
        {
          eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
          recipientId: TARGET_USER_ID,
          actorId: OWNER_USER_ID,
          workspaceId: WORKSPACE_ID,
          data: {
            workspaceName: "Engineering Org",
            role: WorkspaceRole.OWNER,
            previousRole: WorkspaceRole.ADMIN,
          },
        },
      );

      expect(result.role).toBe(WorkspaceRole.OWNER);
    });

    it("rejects non-owner attempting ownership transfer", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(ADMIN_USER_ID, WorkspaceRole.ADMIN));

      await expect(
        service.transferOwnership(
          ADMIN_USER_ID,
          WORKSPACE_ID,
          { userId: TARGET_USER_ID },
        ),
      ).rejects.toThrow(ForbiddenError);
    });

    it("rejects transferring ownership to oneself", async () => {
      await expect(
        service.transferOwnership(
          OWNER_USER_ID,
          WORKSPACE_ID,
          { userId: OWNER_USER_ID },
        ),
      ).rejects.toThrow(BadRequestError);
    });

    it("rolls back the transaction if notification creation fails during transferOwnership", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER, { id: "mem-owner" }))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR, { id: "mem-target" }));

      mockMemberRepo.transferOwnership.mockResolvedValue(
        makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.OWNER, { id: "mem-target" }),
      );

      mockNotifService.createNotification.mockRejectedValueOnce(
        new Error("Notification DB insert failed"),
      );

      await expect(
        service.transferOwnership(
          OWNER_USER_ID,
          WORKSPACE_ID,
          { userId: TARGET_USER_ID },
        ),
      ).rejects.toThrow("Notification DB insert failed");
    });

    it("does not emit notification if repository transferOwnership throws ConflictError", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER, { id: "mem-owner" }))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR, { id: "mem-target" }));

      mockMemberRepo.transferOwnership.mockRejectedValueOnce(
        new ConflictError("Ownership transfer failed: The workspace owner state has changed concurrently."),
      );

      await expect(
        service.transferOwnership(
          OWNER_USER_ID,
          WORKSPACE_ID,
          { userId: TARGET_USER_ID },
        ),
      ).rejects.toThrow(ConflictError);

      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });

    it("throws ConflictError and creates NO notification if target member role changed concurrently", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER, { id: "mem-owner" }))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.ADMIN, { id: "mem-target" }));

      mockMemberRepo.transferOwnership.mockRejectedValueOnce(
        new ConflictError("Ownership transfer failed: Target member role or eligibility changed concurrently."),
      );

      await expect(
        service.transferOwnership(
          OWNER_USER_ID,
          WORKSPACE_ID,
          { userId: TARGET_USER_ID },
        ),
      ).rejects.toThrow(ConflictError);

      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });

    it("throws NotFoundError and rolls back if workspaceRepo.findById returns null during transferOwnership", async () => {
      const ownerRecord = makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER, {
        id: "mem-owner",
      });
      const targetRecord = makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.ADMIN, {
        id: "mem-target",
      });
      const updatedTargetRecord = makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.OWNER, {
        id: "mem-target",
      });

      mockMemberRepo.findMembership
        .mockResolvedValueOnce(ownerRecord)
        .mockResolvedValueOnce(targetRecord);

      mockMemberRepo.transferOwnership.mockResolvedValue(updatedTargetRecord);
      mockWorkspaceRepo.findById.mockResolvedValueOnce(null);

      await expect(
        service.transferOwnership(
          OWNER_USER_ID,
          WORKSPACE_ID,
          { userId: TARGET_USER_ID },
        ),
      ).rejects.toThrow(NotFoundError);

      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when actor is not a member during transferOwnership", async () => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(null);

      await expect(
        service.transferOwnership(
          OTHER_USER_ID,
          WORKSPACE_ID,
          { userId: TARGET_USER_ID },
        ),
      ).rejects.toThrow(NotFoundError);

      expect(mockMemberRepo.transferOwnership).not.toHaveBeenCalled();
      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when target user is not a member during transferOwnership", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(null);

      await expect(
        service.transferOwnership(
          OWNER_USER_ID,
          WORKSPACE_ID,
          { userId: TARGET_USER_ID },
        ),
      ).rejects.toThrow(NotFoundError);

      expect(mockMemberRepo.transferOwnership).not.toHaveBeenCalled();
      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });

    it("rejects transfer when target user is already an owner with BadRequestError", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.OWNER));

      await expect(
        service.transferOwnership(
          OWNER_USER_ID,
          WORKSPACE_ID,
          { userId: TARGET_USER_ID },
        ),
      ).rejects.toThrow(BadRequestError);

      expect(mockMemberRepo.transferOwnership).not.toHaveBeenCalled();
      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // leaveWorkspace
  // =========================================================================
  describe("leaveWorkspace()", () => {
    it("locks the leaving member's row before deleting overrides and the membership (AUTHZ-02 lock order)", async () => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(
        makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.EDITOR),
      );
      mockMemberRepo.deleteMembership.mockResolvedValueOnce({ success: true } as any);

      await service.leaveWorkspace(OTHER_USER_ID, WORKSPACE_ID);

      expect(mockMemberRepo.lockMembershipForUpdate).toHaveBeenCalledWith(
        WORKSPACE_ID,
        OTHER_USER_ID,
        fakeTx,
      );
      const lockedAt = mockMemberRepo.lockMembershipForUpdate.mock.invocationCallOrder[0];
      expect(lockedAt).toBeLessThan(
        mockDocAccessRepo.deleteByUserAndWorkspace.mock.invocationCallOrder[0],
      );
      expect(lockedAt).toBeLessThan(mockMemberRepo.deleteMembership.mock.invocationCallOrder[0]);
    });

    it.each([
      WorkspaceRole.ADMIN,
      WorkspaceRole.EDITOR,
      WorkspaceRole.VIEWER,
    ])("allows %s to leave the workspace successfully", async (role) => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(
        makeMembershipRecord(OTHER_USER_ID, role),
      );
      mockMemberRepo.deleteMembership.mockResolvedValueOnce({ success: true } as any);

      const result = await service.leaveWorkspace(OTHER_USER_ID, WORKSPACE_ID);

      expect(mockMemberRepo.findMembership).toHaveBeenCalledWith(
        WORKSPACE_ID,
        OTHER_USER_ID,
        fakeTx,
      );
      expect(mockDocAccessRepo.deleteByUserAndWorkspace).toHaveBeenCalledWith(
        WORKSPACE_ID,
        OTHER_USER_ID,
        fakeTx,
      );
      expect(mockMemberRepo.deleteMembership).toHaveBeenCalledWith(
        `membership-${OTHER_USER_ID}`,
        role,
        fakeTx,
      );
      expect(result).toEqual({ message: "Successfully left the workspace" });
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledTimes(1);
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledWith(
        OTHER_USER_ID,
        WORKSPACE_ID,
        "LEFT",
      );
    });

    it("atomically cleans up document access overrides for departing member", async () => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(
        makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.EDITOR),
      );
      mockDocAccessRepo.deleteByUserAndWorkspace.mockResolvedValueOnce(2);
      mockMemberRepo.deleteMembership.mockResolvedValueOnce({ success: true } as any);

      await service.leaveWorkspace(OTHER_USER_ID, WORKSPACE_ID);

      expect(mockDocAccessRepo.deleteByUserAndWorkspace).toHaveBeenCalledWith(
        WORKSPACE_ID,
        OTHER_USER_ID,
        fakeTx,
      );
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledWith(
        OTHER_USER_ID,
        WORKSPACE_ID,
        "LEFT",
      );
    });

    it("propagates error and aborts transaction if deleteByUserAndWorkspace fails during leave", async () => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(
        makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.VIEWER),
      );
      mockDocAccessRepo.deleteByUserAndWorkspace.mockRejectedValueOnce(
        new Error("Document access cleanup failure on departure"),
      );

      await expect(
        service.leaveWorkspace(OTHER_USER_ID, WORKSPACE_ID),
      ).rejects.toThrow("Document access cleanup failure on departure");

      expect(mockMemberRepo.deleteMembership).not.toHaveBeenCalled();
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("rejects OWNER attempting to leave workspace with BadRequestError", async () => {
      mockMemberRepo.findMembership.mockResolvedValue(
        makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER),
      );

      await expect(
        service.leaveWorkspace(OWNER_USER_ID, WORKSPACE_ID),
      ).rejects.toThrow(BadRequestError);

      await expect(
        service.leaveWorkspace(OWNER_USER_ID, WORKSPACE_ID),
      ).rejects.toThrow(
        "The owner cannot leave the workspace. You must transfer ownership or delete the workspace.",
      );

      expect(mockMemberRepo.deleteMembership).not.toHaveBeenCalled();
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when actor is not a workspace member", async () => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(null);

      await expect(
        service.leaveWorkspace(OTHER_USER_ID, WORKSPACE_ID),
      ).rejects.toThrow(NotFoundError);

      expect(mockMemberRepo.deleteMembership).not.toHaveBeenCalled();
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("propagates ConflictError when member role changed concurrently during departure (optimistic lock)", async () => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(
        makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.EDITOR),
      );
      mockMemberRepo.deleteMembership.mockRejectedValueOnce(
        new ConflictError("Member state has changed concurrently. Operation aborted."),
      );

      await expect(
        service.leaveWorkspace(OTHER_USER_ID, WORKSPACE_ID),
      ).rejects.toThrow(ConflictError);
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("propagates repository database failure when deleting membership during leave", async () => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(
        makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.VIEWER),
      );
      mockMemberRepo.deleteMembership.mockRejectedValueOnce(
        new Error("Database connection timeout"),
      );

      await expect(
        service.leaveWorkspace(OTHER_USER_ID, WORKSPACE_ID),
      ).rejects.toThrow("Database connection timeout");
      expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
    });

    it("does not fail leave operation if emitMembershipRevoked rejects with an error", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      mockMemberRepo.findMembership.mockResolvedValueOnce(
        makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.EDITOR),
      );
      mockMemberRepo.deleteMembership.mockResolvedValueOnce({ success: true } as any);
      mockMembershipEmitter.emitMembershipRevoked.mockRejectedValueOnce(
        new Error("Socket cluster failure during departure"),
      );

      const result = await service.leaveWorkspace(OTHER_USER_ID, WORKSPACE_ID);

      expect(result).toEqual({ message: "Successfully left the workspace" });
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledWith(
        OTHER_USER_ID,
        WORKSPACE_ID,
        "LEFT",
      );
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          actorUserId: OTHER_USER_ID,
          workspaceId: WORKSPACE_ID,
        }),
        "Failed to emit workspace membership revoked event after member left",
      );
    });

    it("does not fail leave operation if emitMembershipRevoked throws synchronously", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      mockMemberRepo.findMembership.mockResolvedValueOnce(
        makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.VIEWER),
      );
      mockMemberRepo.deleteMembership.mockResolvedValueOnce({ success: true } as any);
      mockMembershipEmitter.emitMembershipRevoked.mockImplementationOnce(() => {
        throw new Error("Synchronous emitter exception on departure");
      });

      const result = await service.leaveWorkspace(OTHER_USER_ID, WORKSPACE_ID);

      expect(result).toEqual({ message: "Successfully left the workspace" });
      expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledWith(
        OTHER_USER_ID,
        WORKSPACE_ID,
        "LEFT",
      );
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          actorUserId: OTHER_USER_ID,
          workspaceId: WORKSPACE_ID,
        }),
        "Failed to emit workspace membership revoked event after member left",
      );
    });

    it("ensures emitMembershipRevoked is invoked strictly after the database transaction has committed", async () => {
      const executionSteps: string[] = [];

      mockPrisma.$transaction.mockImplementation(async (callback: any) => {
        executionSteps.push("transaction:start");
        const txResult = await callback(fakeTx);
        executionSteps.push("transaction:commit");
        return txResult;
      });

      mockMembershipEmitter.emitMembershipRevoked.mockImplementation(async () => {
        executionSteps.push("emitter:emitMembershipRevoked");
      });

      mockMemberRepo.findMembership.mockResolvedValueOnce(
        makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.EDITOR),
      );

      mockMemberRepo.deleteMembership.mockImplementation(async () => {
        executionSteps.push("transaction:deleteMembership");
        return { success: true } as any;
      });

      const result = await service.leaveWorkspace(OTHER_USER_ID, WORKSPACE_ID);

      expect(result).toEqual({ message: "Successfully left the workspace" });
      expect(executionSteps).toEqual([
        "transaction:start",
        "transaction:deleteMembership",
        "transaction:commit",
        "emitter:emitMembershipRevoked",
      ]);
    });
  });

  // =========================================================================
  // RT-02: post-commit realtime push of persisted notifications
  // =========================================================================
  describe("RT-02: notification:created push after commit", () => {
    const persistedNotification = {
      id: "00000000-0000-4000-8000-000000000099",
      eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
      recipientId: TARGET_USER_ID,
      actorId: OWNER_USER_ID,
      workspaceId: WORKSPACE_ID,
      documentId: null,
      data: {
        workspaceName: "Engineering Org",
        role: WorkspaceRole.EDITOR,
        previousRole: WorkspaceRole.VIEWER,
      },
      readAt: null,
      createdAt: NOW,
      actor: { id: OWNER_USER_ID, name: "Owner User" },
    };

    /** Records transaction start/commit and emitter calls in order. */
    function trackTransactionAndEmits(): string[] {
      const steps: string[] = [];
      mockPrisma.$transaction.mockImplementation(async (callback: any) => {
        steps.push("transaction:start");
        const txResult = await callback(fakeTx);
        steps.push("transaction:commit");
        return txResult;
      });
      mockNotificationEmitter.emitNotificationsCreated.mockImplementation(() => {
        steps.push("emitter:emitNotificationsCreated");
      });
      return steps;
    }

    describe("changeMemberRole()", () => {
      function arrangeRoleChange() {
        mockMemberRepo.findMembership
          .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
          .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER));
        mockMemberRepo.updateMembershipRole.mockResolvedValue(
          makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR),
        );
      }

      it("emits the persisted notification exactly once, after the transaction commits", async () => {
        arrangeRoleChange();
        mockNotifService.createNotification.mockResolvedValueOnce(persistedNotification as any);
        const steps = trackTransactionAndEmits();

        const result = await service.changeMemberRole(
          OWNER_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.EDITOR },
        );

        expect(mockNotificationEmitter.emitNotificationsCreated).toHaveBeenCalledTimes(1);
        expect(mockNotificationEmitter.emitNotificationsCreated).toHaveBeenCalledWith([
          persistedNotification,
        ]);
        expect(steps).toEqual([
          "transaction:start",
          "transaction:commit",
          "emitter:emitNotificationsCreated",
        ]);
        // Response contract unchanged: the member DTO only
        expect(result).toEqual({
          id: `membership-${TARGET_USER_ID}`,
          userId: TARGET_USER_ID,
          email: `${TARGET_USER_ID}@test.com`,
          name: `User ${TARGET_USER_ID}`,
          role: WorkspaceRole.EDITOR,
          joinedAt: NOW,
        });
      });

      it("does not emit when createNotification returns null", async () => {
        arrangeRoleChange();
        mockNotifService.createNotification.mockResolvedValueOnce(null);

        const result = await service.changeMemberRole(
          OWNER_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.EDITOR },
        );

        expect(result.role).toBe(WorkspaceRole.EDITOR);
        expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
      });

      it("does not emit for the no-op (same role) path", async () => {
        mockMemberRepo.findMembership
          .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
          .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR));

        await service.changeMemberRole(
          OWNER_USER_ID,
          WORKSPACE_ID,
          TARGET_USER_ID,
          { role: WorkspaceRole.EDITOR },
        );

        expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
      });

      it("does not emit when the transaction rejects after the notification was created", async () => {
        arrangeRoleChange();
        mockNotifService.createNotification.mockResolvedValueOnce(persistedNotification as any);
        mockPrisma.$transaction.mockImplementation(async (callback: any) => {
          await callback(fakeTx);
          throw new Error("commit failed");
        });

        await expect(
          service.changeMemberRole(
            OWNER_USER_ID,
            WORKSPACE_ID,
            TARGET_USER_ID,
            { role: WorkspaceRole.EDITOR },
          ),
        ).rejects.toThrow("commit failed");

        expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
      });
    });

    describe("transferOwnership()", () => {
      const newOwnerNotification = {
        ...persistedNotification,
        data: {
          workspaceName: "Engineering Org",
          role: WorkspaceRole.OWNER,
          previousRole: WorkspaceRole.ADMIN,
        },
      };

      function arrangeTransfer() {
        mockMemberRepo.findMembership
          .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER, { id: "mem-owner" }))
          .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.ADMIN, { id: "mem-target" }));
        mockMemberRepo.transferOwnership.mockResolvedValue(
          makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.OWNER, { id: "mem-target" }),
        );
      }

      it("emits only the new owner's notification, after the transaction commits", async () => {
        arrangeTransfer();
        mockNotifService.createNotification.mockResolvedValueOnce(newOwnerNotification as any);
        const steps = trackTransactionAndEmits();

        const result = await service.transferOwnership(OWNER_USER_ID, WORKSPACE_ID, {
          userId: TARGET_USER_ID,
        });

        // The demoted owner is the actor: still exactly one notification, for the new owner
        expect(mockNotifService.createNotification).toHaveBeenCalledTimes(1);
        expect(mockNotifService.createNotification.mock.calls[0]![1]).toMatchObject({
          recipientId: TARGET_USER_ID,
          actorId: OWNER_USER_ID,
        });
        expect(mockNotificationEmitter.emitNotificationsCreated).toHaveBeenCalledTimes(1);
        expect(mockNotificationEmitter.emitNotificationsCreated).toHaveBeenCalledWith([
          newOwnerNotification,
        ]);
        expect(steps).toEqual([
          "transaction:start",
          "transaction:commit",
          "emitter:emitNotificationsCreated",
        ]);
        expect(result.role).toBe(WorkspaceRole.OWNER);
        expect(result.userId).toBe(TARGET_USER_ID);
      });

      it("does not emit when createNotification returns null", async () => {
        arrangeTransfer();
        mockNotifService.createNotification.mockResolvedValueOnce(null);

        const result = await service.transferOwnership(OWNER_USER_ID, WORKSPACE_ID, {
          userId: TARGET_USER_ID,
        });

        expect(result.role).toBe(WorkspaceRole.OWNER);
        expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
      });

      it("does not emit when the transaction rejects after the notification was created", async () => {
        arrangeTransfer();
        mockNotifService.createNotification.mockResolvedValueOnce(newOwnerNotification as any);
        mockPrisma.$transaction.mockImplementation(async (callback: any) => {
          await callback(fakeTx);
          throw new Error("commit failed");
        });

        await expect(
          service.transferOwnership(OWNER_USER_ID, WORKSPACE_ID, { userId: TARGET_USER_ID }),
        ).rejects.toThrow("commit failed");

        expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
      });

      it("does not emit when the repository transfer fails (rollback)", async () => {
        mockMemberRepo.findMembership
          .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER, { id: "mem-owner" }))
          .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.ADMIN, { id: "mem-target" }));
        mockMemberRepo.transferOwnership.mockRejectedValueOnce(
          new ConflictError("Ownership transfer failed: The workspace owner state has changed concurrently."),
        );

        await expect(
          service.transferOwnership(OWNER_USER_ID, WORKSPACE_ID, { userId: TARGET_USER_ID }),
        ).rejects.toThrow(ConflictError);

        expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
      });
    });

    it("removeMember and leaveWorkspace do not push notification:created (they create no notification)", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR));
      mockMemberRepo.deleteMembership.mockResolvedValue({ success: true } as any);

      await service.removeMember(OWNER_USER_ID, WORKSPACE_ID, TARGET_USER_ID);

      mockMemberRepo.findMembership.mockResolvedValueOnce(
        makeMembershipRecord(OTHER_USER_ID, WorkspaceRole.EDITOR),
      );
      await service.leaveWorkspace(OTHER_USER_ID, WORKSPACE_ID);

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // NOTIF-02: an internal notification validation failure aborts the operation as a 500
  // =========================================================================
  describe("NOTIF-02: InternalNotificationValidationError from createNotification", () => {
    it("changeMemberRole rejects with it (transaction aborted) and emits nothing", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.VIEWER));
      mockMemberRepo.updateMembershipRole.mockResolvedValue(
        makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.EDITOR),
      );
      const internalError = new InternalNotificationValidationError();
      mockNotifService.createNotification.mockRejectedValueOnce(internalError);

      await expect(
        service.changeMemberRole(OWNER_USER_ID, WORKSPACE_ID, TARGET_USER_ID, {
          role: WorkspaceRole.EDITOR,
        }),
      ).rejects.toBe(internalError);

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });

    it("transferOwnership rejects with it (transaction aborted) and emits nothing", async () => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembershipRecord(OWNER_USER_ID, WorkspaceRole.OWNER, { id: "mem-owner" }))
        .mockResolvedValueOnce(makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.ADMIN, { id: "mem-target" }));
      mockMemberRepo.transferOwnership.mockResolvedValue(
        makeMembershipRecord(TARGET_USER_ID, WorkspaceRole.OWNER, { id: "mem-target" }),
      );
      const internalError = new InternalNotificationValidationError();
      mockNotifService.createNotification.mockRejectedValueOnce(internalError);

      await expect(
        service.transferOwnership(OWNER_USER_ID, WORKSPACE_ID, { userId: TARGET_USER_ID }),
      ).rejects.toBe(internalError);

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });
  });
});
