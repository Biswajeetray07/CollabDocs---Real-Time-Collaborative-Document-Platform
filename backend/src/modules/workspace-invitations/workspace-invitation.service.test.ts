import { describe, it, expect, vi, beforeEach } from "vitest";
import { WorkspaceInvitationService } from "./workspace-invitation.service.js";
import {
  Prisma,
  WorkspaceRole,
  WorkspaceInvitationStatus,
  NotificationEventType,
} from "../../generated/prisma/client.js";
import {
  BadRequestError,
  NotFoundError,
  ForbiddenError,
  ConflictError,
} from "../../errors/app.error.js";
import type { RawWorkspaceInvitationRecord } from "./workspace-invitation.dto.js";
import { InternalNotificationValidationError } from "../notifications/notification.dto.js";

/** MAINT-03: the service receives the route schema's output, defaults already applied. */
const DEFAULT_LIST_QUERY = { limit: 20, offset: 0 };

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_USER_ID = "22222222-2222-4222-8222-222222222222";
const ADMIN_USER_ID = "33333333-3333-4333-8333-333333333333";
const VIEWER_USER_ID = "44444444-4444-4444-8444-444444444444";
const EDITOR_USER_ID = "77777777-7777-4777-8777-777777777777";
const INVITEE_USER_ID = "55555555-5555-4555-8555-555555555555";
const INVITATION_ID = "66666666-6666-4666-8666-666666666666";
const INVITEE_EMAIL = "bob@example.com";

function makeFakeInvitation(
  overrides: Partial<RawWorkspaceInvitationRecord> = {},
): RawWorkspaceInvitationRecord {
  return {
    id: INVITATION_ID,
    workspaceId: WORKSPACE_ID,
    inviterId: OWNER_USER_ID,
    inviteeId: INVITEE_USER_ID,
    inviteeEmail: INVITEE_EMAIL,
    role: WorkspaceRole.EDITOR,
    status: WorkspaceInvitationStatus.PENDING,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    createdAt: new Date(),
    updatedAt: new Date(),
    workspace: {
      id: WORKSPACE_ID,
      name: "Engineering Team",
    },
    inviter: {
      id: OWNER_USER_ID,
      name: "Alice Owner",
      email: "alice@example.com",
    },
    ...overrides,
  };
}

describe("WorkspaceInvitationService", () => {
  let service: WorkspaceInvitationService;
  let mockRepo: {
    findWorkspaceMembership: ReturnType<typeof vi.fn>;
    findUserByEmail: ReturnType<typeof vi.fn>;
    findUserById: ReturnType<typeof vi.fn>;
    linkInvitee: ReturnType<typeof vi.fn>;
    createInvitation: ReturnType<typeof vi.fn>;
    findById: ReturnType<typeof vi.fn>;
    findPendingInvitation: ReturnType<typeof vi.fn>;
    listReceivedInvitations: ReturnType<typeof vi.fn>;
    listWorkspaceInvitations: ReturnType<typeof vi.fn>;
    updateStatusIfPending: ReturnType<typeof vi.fn>;
    updateStatusIfPendingAndNotExpired: ReturnType<typeof vi.fn>;
    createWorkspaceMembership: ReturnType<typeof vi.fn>;
  };
  let mockNotifService: {
    createNotification: ReturnType<typeof vi.fn>;
  };
  let mockDb: {
    $transaction: ReturnType<typeof vi.fn>;
  };
  let mockNotificationEmitter: {
    emitNotificationsCreated: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.resetAllMocks();

    mockRepo = {
      findWorkspaceMembership: vi.fn(),
      findUserByEmail: vi.fn(),
      // Default: the authenticated actor is the invited account
      findUserById: vi.fn().mockResolvedValue({ id: INVITEE_USER_ID, email: INVITEE_EMAIL }),
      linkInvitee: vi.fn().mockResolvedValue({ count: 0 }),
      createInvitation: vi.fn(),
      findById: vi.fn(),
      findPendingInvitation: vi.fn(),
      listReceivedInvitations: vi.fn(),
      listWorkspaceInvitations: vi.fn(),
      updateStatusIfPending: vi.fn().mockResolvedValue({ count: 1 }),
      updateStatusIfPendingAndNotExpired: vi.fn().mockResolvedValue({ count: 1 }),
      createWorkspaceMembership: vi.fn(),
    };

    mockNotifService = {
      createNotification: vi.fn().mockResolvedValue(null),
    };

    mockDb = {
      $transaction: vi.fn().mockImplementation(async (callback) => {
        const fakeTx = { _isTx: true };
        return callback(fakeTx);
      }),
    };

    mockNotificationEmitter = {
      emitNotificationsCreated: vi.fn(),
    };

    service = new WorkspaceInvitationService(
      mockRepo as any,
      mockNotifService as any,
      mockDb as any,
      mockNotificationEmitter as any,
    );
  });

  describe("createInvitation()", () => {
    const validPayload = {
      workspaceId: WORKSPACE_ID,
      email: INVITEE_EMAIL,
      role: WorkspaceRole.EDITOR,
    };

    it("successfully creates an invitation and in-app notification when actor is OWNER", async () => {
      mockRepo.findWorkspaceMembership
        .mockResolvedValueOnce({
          id: "mem-owner",
          role: WorkspaceRole.OWNER,
        })
        .mockResolvedValueOnce(null);

      mockRepo.findUserByEmail.mockResolvedValue({
        id: INVITEE_USER_ID,
        email: INVITEE_EMAIL,
        name: "Bob Invitee",
      });

      mockRepo.findPendingInvitation.mockResolvedValue(null);

      const fakeInvitation = makeFakeInvitation();
      mockRepo.createInvitation.mockResolvedValue(fakeInvitation);

      const result = await service.createInvitation(
        OWNER_USER_ID,
        validPayload,
      );

      expect(mockDb.$transaction).toHaveBeenCalledTimes(1);
      expect(mockRepo.createInvitation).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: WORKSPACE_ID,
          inviterId: OWNER_USER_ID,
          inviteeId: INVITEE_USER_ID,
          inviteeEmail: INVITEE_EMAIL,
          role: WorkspaceRole.EDITOR,
        }),
        expect.anything(),
      );

      expect(mockNotifService.createNotification).toHaveBeenCalledWith(
        expect.anything(),
        {
          eventType: NotificationEventType.WORKSPACE_INVITATION_RECEIVED,
          recipientId: INVITEE_USER_ID,
          actorId: OWNER_USER_ID,
          workspaceId: WORKSPACE_ID,
          data: {
            invitationId: fakeInvitation.id,
            workspaceName: fakeInvitation.workspace.name,
            role: WorkspaceRole.EDITOR,
          },
        },
      );

      expect(result.id).toBe(INVITATION_ID);
      expect(result.role).toBe(WorkspaceRole.EDITOR);
      expect(result.status).toBe(WorkspaceInvitationStatus.PENDING);
    });

    it("allows ADMIN to create an invitation", async () => {
      mockRepo.findWorkspaceMembership
        .mockResolvedValueOnce({
          id: "mem-admin",
          role: WorkspaceRole.ADMIN,
        })
        .mockResolvedValueOnce(null);

      mockRepo.findUserByEmail.mockResolvedValue({
        id: INVITEE_USER_ID,
        email: INVITEE_EMAIL,
        name: "Bob Invitee",
      });

      mockRepo.findPendingInvitation.mockResolvedValue(null);
      mockRepo.createInvitation.mockResolvedValue(makeFakeInvitation());

      const result = await service.createInvitation(
        ADMIN_USER_ID,
        validPayload,
      );

      expect(result.id).toBe(INVITATION_ID);
    });

    it("rejects non-member with NotFoundError to prevent tenant enumeration", async () => {
      mockRepo.findWorkspaceMembership.mockResolvedValue(null);

      await expect(
        service.createInvitation("unknown-user-id", validPayload),
      ).rejects.toThrow(NotFoundError);
    });

    it("rejects VIEWER or EDITOR actor with ForbiddenError (Requirement 8)", async () => {
      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-viewer",
        role: WorkspaceRole.VIEWER,
      });

      await expect(
        service.createInvitation(VIEWER_USER_ID, validPayload),
      ).rejects.toThrow("Only workspace OWNER or ADMIN can invite users");

      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-editor",
        role: WorkspaceRole.EDITOR,
      });

      await expect(
        service.createInvitation(EDITOR_USER_ID, validPayload),
      ).rejects.toThrow("Only workspace OWNER or ADMIN can invite users");
    });

    describe("email enumeration resistance (SEC-02)", () => {
      function ownerActor() {
        mockRepo.findWorkspaceMembership.mockResolvedValueOnce({
          id: "mem-owner",
          role: WorkspaceRole.OWNER,
        });
      }

      it("invites an unregistered email without revealing that no account exists", async () => {
        ownerActor();
        mockRepo.findUserByEmail.mockResolvedValue(null);
        mockRepo.findPendingInvitation.mockResolvedValue(null);
        mockRepo.createInvitation.mockResolvedValue(makeFakeInvitation({ inviteeId: null }));

        const result = await service.createInvitation(OWNER_USER_ID, validPayload);

        expect(mockRepo.createInvitation).toHaveBeenCalledWith(
          expect.objectContaining({
            workspaceId: WORKSPACE_ID,
            inviterId: OWNER_USER_ID,
            inviteeId: null,
            inviteeEmail: INVITEE_EMAIL,
            role: WorkspaceRole.EDITOR,
          }),
          expect.anything(),
        );
        // No account to notify; membership checks are skipped (nothing to check)
        expect(mockNotifService.createNotification).not.toHaveBeenCalled();
        expect(mockRepo.findWorkspaceMembership).toHaveBeenCalledTimes(1);
        expect(result.invitee).toEqual({ email: INVITEE_EMAIL });
      });

      it("returns an identical result for registered and unregistered emails", async () => {
        const base = makeFakeInvitation();

        ownerActor();
        mockRepo.findWorkspaceMembership.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
        mockRepo.findUserByEmail.mockResolvedValueOnce({
          id: INVITEE_USER_ID,
          email: INVITEE_EMAIL,
          name: "Bob Invitee",
        });
        mockRepo.findPendingInvitation.mockResolvedValue(null);
        mockRepo.createInvitation.mockResolvedValueOnce(base);
        const registered = await service.createInvitation(OWNER_USER_ID, validPayload);

        ownerActor();
        mockRepo.findUserByEmail.mockResolvedValueOnce(null);
        mockRepo.createInvitation.mockResolvedValueOnce({ ...base, inviteeId: null });
        const unregistered = await service.createInvitation(OWNER_USER_ID, validPayload);

        expect(unregistered).toEqual(registered);
        expect(JSON.stringify(registered)).not.toContain(INVITEE_USER_ID);
        expect(JSON.stringify(registered)).not.toContain("Bob Invitee");
      });

      it("detects duplicate pending invitations by email for an unregistered address too", async () => {
        ownerActor();
        mockRepo.findUserByEmail.mockResolvedValue(null);
        mockRepo.findPendingInvitation.mockResolvedValue({
          id: "existing-inv-1",
          expiresAt: new Date(Date.now() + 100000),
          status: WorkspaceInvitationStatus.PENDING,
        });

        await expect(
          service.createInvitation(OWNER_USER_ID, validPayload),
        ).rejects.toThrow("A pending invitation already exists for this user in this workspace");

        expect(mockRepo.findPendingInvitation).toHaveBeenCalledWith(WORKSPACE_ID, INVITEE_EMAIL);
        expect(mockRepo.createInvitation).not.toHaveBeenCalled();
        expect(mockNotifService.createNotification).not.toHaveBeenCalled();
      });

      it("replaces an expired pending invitation for an unregistered address", async () => {
        ownerActor();
        mockRepo.findUserByEmail.mockResolvedValue(null);
        mockRepo.findPendingInvitation.mockResolvedValue({
          id: "expired-inv-1",
          expiresAt: new Date(Date.now() - 5000),
          status: WorkspaceInvitationStatus.PENDING,
        });
        mockRepo.createInvitation.mockResolvedValue(makeFakeInvitation({ inviteeId: null }));

        await service.createInvitation(OWNER_USER_ID, validPayload);

        expect(mockRepo.updateStatusIfPending).toHaveBeenCalledWith(
          "expired-inv-1",
          WorkspaceInvitationStatus.EXPIRED,
        );
        expect(mockRepo.createInvitation).toHaveBeenCalledTimes(1);
      });

      it("still enforces authorization before resolving the email", async () => {
        mockRepo.findWorkspaceMembership.mockResolvedValueOnce({
          id: "mem-editor",
          role: WorkspaceRole.EDITOR,
        });

        await expect(
          service.createInvitation(EDITOR_USER_ID, validPayload),
        ).rejects.toThrow(ForbiddenError);
        expect(mockRepo.findUserByEmail).not.toHaveBeenCalled();
        expect(mockRepo.createInvitation).not.toHaveBeenCalled();
      });
    });

    it("rejects if actor attempts to invite themselves", async () => {
      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-owner",
        role: WorkspaceRole.OWNER,
      });
      mockRepo.findUserByEmail.mockResolvedValue({
        id: OWNER_USER_ID,
        email: "alice@example.com",
      });

      await expect(
        service.createInvitation(OWNER_USER_ID, {
          ...validPayload,
          email: "alice@example.com",
        }),
      ).rejects.toThrow(BadRequestError);
    });

    it("rejects with ConflictError if invitee is already a workspace member (Requirement 6)", async () => {
      mockRepo.findWorkspaceMembership
        .mockResolvedValueOnce({
          id: "mem-owner",
          role: WorkspaceRole.OWNER,
        })
        .mockResolvedValueOnce({
          id: "mem-bob",
          role: WorkspaceRole.VIEWER,
        });

      mockRepo.findUserByEmail.mockResolvedValue({
        id: INVITEE_USER_ID,
        email: INVITEE_EMAIL,
      });

      await expect(
        service.createInvitation(OWNER_USER_ID, validPayload),
      ).rejects.toThrow("User is already a member of this workspace");
    });

    it("rejects with ConflictError if invitee becomes a workspace member concurrently right before invitation insertion in transaction", async () => {
      mockRepo.findWorkspaceMembership
        .mockResolvedValueOnce({
          id: "mem-owner",
          role: WorkspaceRole.OWNER,
        })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: "mem-concurrent-bob",
          role: WorkspaceRole.VIEWER,
        });

      mockRepo.findUserByEmail.mockResolvedValue({
        id: INVITEE_USER_ID,
        email: INVITEE_EMAIL,
      });

      mockRepo.findPendingInvitation.mockResolvedValue(null);

      await expect(
        service.createInvitation(OWNER_USER_ID, validPayload),
      ).rejects.toThrow("User is already a member of this workspace");

      expect(mockRepo.findWorkspaceMembership).toHaveBeenCalledTimes(3);
      expect(mockRepo.findWorkspaceMembership).toHaveBeenNthCalledWith(
        3,
        WORKSPACE_ID,
        INVITEE_USER_ID,
        expect.objectContaining({ _isTx: true }),
      );

      expect(mockRepo.createInvitation).not.toHaveBeenCalled();
      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });

    it("rejects with ConflictError if an active pending invitation already exists", async () => {
      mockRepo.findWorkspaceMembership
        .mockResolvedValueOnce({
          id: "mem-owner",
          role: WorkspaceRole.OWNER,
        })
        .mockResolvedValueOnce(null);

      mockRepo.findUserByEmail.mockResolvedValue({
        id: INVITEE_USER_ID,
        email: INVITEE_EMAIL,
      });

      mockRepo.findPendingInvitation.mockResolvedValue({
        id: "existing-inv-1",
        expiresAt: new Date(Date.now() + 100000),
        status: WorkspaceInvitationStatus.PENDING,
      });

      await expect(
        service.createInvitation(OWNER_USER_ID, validPayload),
      ).rejects.toThrow(ConflictError);
      expect(mockRepo.findPendingInvitation).toHaveBeenCalledWith(WORKSPACE_ID, INVITEE_EMAIL);
      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    });

    it("allows re-invitation if previous pending invitation has expired and transitions previous to EXPIRED", async () => {
      mockRepo.findWorkspaceMembership
        .mockResolvedValueOnce({
          id: "mem-owner",
          role: WorkspaceRole.OWNER,
        })
        .mockResolvedValueOnce(null);

      mockRepo.findUserByEmail.mockResolvedValue({
        id: INVITEE_USER_ID,
        email: INVITEE_EMAIL,
      });

      mockRepo.findPendingInvitation.mockResolvedValue({
        id: "expired-inv-1",
        expiresAt: new Date(Date.now() - 5000),
        status: WorkspaceInvitationStatus.PENDING,
      });

      mockRepo.createInvitation.mockResolvedValue(makeFakeInvitation());

      const result = await service.createInvitation(OWNER_USER_ID, validPayload);

      expect(mockRepo.updateStatusIfPending).toHaveBeenCalledWith(
        "expired-inv-1",
        WorkspaceInvitationStatus.EXPIRED,
      );
      expect(result.id).toBe(INVITATION_ID);
    });

    it("rejects with ConflictError if competing request modifies the expired pending invitation concurrently", async () => {
      mockRepo.findWorkspaceMembership
        .mockResolvedValueOnce({
          id: "mem-owner",
          role: WorkspaceRole.OWNER,
        })
        .mockResolvedValueOnce(null);

      mockRepo.findUserByEmail.mockResolvedValue({
        id: INVITEE_USER_ID,
        email: INVITEE_EMAIL,
      });

      mockRepo.findPendingInvitation.mockResolvedValue({
        id: "expired-inv-1",
        expiresAt: new Date(Date.now() - 5000),
        status: WorkspaceInvitationStatus.PENDING,
      });

      mockRepo.updateStatusIfPending.mockResolvedValueOnce({ count: 0 });

      await expect(
        service.createInvitation(OWNER_USER_ID, validPayload),
      ).rejects.toThrow("The invitation was processed concurrently. Please try again.");
    });

    it("rolls back the invitation when notification creation fails (Requirement 1)", async () => {
      mockRepo.findWorkspaceMembership
        .mockResolvedValueOnce({
          id: "mem-owner",
          role: WorkspaceRole.OWNER,
        })
        .mockResolvedValueOnce(null);

      mockRepo.findUserByEmail.mockResolvedValue({
        id: INVITEE_USER_ID,
        email: INVITEE_EMAIL,
      });

      mockRepo.findPendingInvitation.mockResolvedValue(null);
      mockRepo.createInvitation.mockResolvedValue(makeFakeInvitation());

      const notifError = new Error("Notification dispatch service offline");
      mockNotifService.createNotification.mockRejectedValue(notifError);

      await expect(
        service.createInvitation(OWNER_USER_ID, validPayload),
      ).rejects.toThrow("Notification dispatch service offline");
    });

    it("safely rejects concurrent duplicate invitation creation when database returns P2002 (Requirement 7)", async () => {
      mockRepo.findWorkspaceMembership
        .mockResolvedValueOnce({
          id: "mem-owner",
          role: WorkspaceRole.OWNER,
        })
        .mockResolvedValueOnce(null);

      mockRepo.findUserByEmail.mockResolvedValue({
        id: INVITEE_USER_ID,
        email: INVITEE_EMAIL,
      });

      mockRepo.findPendingInvitation.mockResolvedValue(null);

      mockDb.$transaction.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
          code: "P2002",
          clientVersion: "7.10.0",
        }),
      );

      await expect(
        service.createInvitation(OWNER_USER_ID, validPayload),
      ).rejects.toThrow(ConflictError);
    });

    // Requirement 9 (only EDITOR/VIEWER can be invited) is enforced by the route schema:
    // workspace-invitation.validator.test.ts and the 400 case in workspace-invitation.routes.test.ts.
  });

  describe("listReceivedInvitations()", () => {
    it("returns invitations for authenticated user", async () => {
      const records = [makeFakeInvitation()];
      mockRepo.listReceivedInvitations.mockResolvedValue(records);

      const result = await service.listReceivedInvitations(INVITEE_USER_ID, {
        limit: 10,
        offset: 0,
      });

      expect(mockRepo.findUserById).toHaveBeenCalledWith(INVITEE_USER_ID);
      expect(mockRepo.listReceivedInvitations).toHaveBeenCalledWith(
        INVITEE_EMAIL,
        {
          status: undefined,
          limit: 10,
          offset: 0,
        },
      );
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe(INVITATION_ID);
    });

    it("includes invitations sent to the account's email before it was registered", async () => {
      mockRepo.listReceivedInvitations.mockResolvedValue([
        makeFakeInvitation({ inviteeId: null }),
      ]);

      const result = await service.listReceivedInvitations(INVITEE_USER_ID, DEFAULT_LIST_QUERY);

      expect(mockRepo.listReceivedInvitations).toHaveBeenCalledWith(
        INVITEE_EMAIL,
        expect.anything(),
      );
      expect(result).toHaveLength(1);
    });

    it("returns an empty list when the authenticated account no longer exists", async () => {
      mockRepo.findUserById.mockResolvedValue(null);

      await expect(
        service.listReceivedInvitations(INVITEE_USER_ID, DEFAULT_LIST_QUERY),
      ).resolves.toEqual([]);
      expect(mockRepo.listReceivedInvitations).not.toHaveBeenCalled();
    });

    it("maps expired pending invitation to EXPIRED status in DTO (Requirement 6)", async () => {
      const expiredRecord = makeFakeInvitation({
        status: WorkspaceInvitationStatus.PENDING,
        expiresAt: new Date(Date.now() - 60000),
      });
      mockRepo.listReceivedInvitations.mockResolvedValue([expiredRecord]);

      const result = await service.listReceivedInvitations(INVITEE_USER_ID, DEFAULT_LIST_QUERY);

      expect(result[0].status).toBe(WorkspaceInvitationStatus.EXPIRED);
    });
  });

  describe("listWorkspaceInvitations()", () => {
    it("allows OWNER to list workspace invitations", async () => {
      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-owner",
        role: WorkspaceRole.OWNER,
      });
      mockRepo.listWorkspaceInvitations.mockResolvedValue([makeFakeInvitation()]);

      const result = await service.listWorkspaceInvitations(
        OWNER_USER_ID,
        WORKSPACE_ID,
        DEFAULT_LIST_QUERY,
      );

      expect(result).toHaveLength(1);
    });

    it("allows ADMIN to list workspace invitations", async () => {
      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-admin",
        role: WorkspaceRole.ADMIN,
      });
      mockRepo.listWorkspaceInvitations.mockResolvedValue([makeFakeInvitation()]);

      const result = await service.listWorkspaceInvitations(
        ADMIN_USER_ID,
        WORKSPACE_ID,
        DEFAULT_LIST_QUERY,
      );

      expect(result).toHaveLength(1);
    });

    it("rejects non-member with NotFoundError", async () => {
      mockRepo.findWorkspaceMembership.mockResolvedValue(null);

      await expect(
        service.listWorkspaceInvitations(OWNER_USER_ID, WORKSPACE_ID, DEFAULT_LIST_QUERY),
      ).rejects.toThrow(NotFoundError);
    });

    it("rejects VIEWER or EDITOR with ForbiddenError", async () => {
      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-viewer",
        role: WorkspaceRole.VIEWER,
      });

      await expect(
        service.listWorkspaceInvitations(VIEWER_USER_ID, WORKSPACE_ID, DEFAULT_LIST_QUERY),
      ).rejects.toThrow(ForbiddenError);
    });
  });

  describe("respondToInvitation()", () => {
    it("accepts invitation: creates membership and updates status in one transaction", async () => {
      const invitation = makeFakeInvitation();
      mockRepo.findById
        .mockResolvedValueOnce(invitation) // initial check
        .mockResolvedValueOnce({
          ...invitation,
          status: WorkspaceInvitationStatus.ACCEPTED,
        }); // within tx check after update

      mockRepo.updateStatusIfPending.mockResolvedValue({ count: 1 });
      mockRepo.findWorkspaceMembership.mockResolvedValue(null);

      const result = await service.respondToInvitation(
        INVITEE_USER_ID,
        INVITATION_ID,
        { status: WorkspaceInvitationStatus.ACCEPTED },
      );

      expect(mockDb.$transaction).toHaveBeenCalledTimes(1);
      expect(mockRepo.updateStatusIfPendingAndNotExpired).toHaveBeenCalledWith(
        INVITATION_ID,
        WorkspaceInvitationStatus.ACCEPTED,
        expect.anything(),
      );
      expect(mockRepo.createWorkspaceMembership).toHaveBeenCalledWith(
        {
          workspaceId: WORKSPACE_ID,
          userId: INVITEE_USER_ID,
          role: WorkspaceRole.EDITOR,
        },
        expect.anything(),
      );
      expect(mockRepo.linkInvitee).toHaveBeenCalledWith(
        INVITATION_ID,
        INVITEE_USER_ID,
        expect.objectContaining({ _isTx: true }),
      );
      expect(result.status).toBe(WorkspaceInvitationStatus.ACCEPTED);
    });

    it("accepts an invitation sent before the account existed and links it to the accepting account", async () => {
      const unlinked = makeFakeInvitation({ inviteeId: null });
      mockRepo.findById
        .mockResolvedValueOnce(unlinked)
        .mockResolvedValueOnce({ ...unlinked, inviteeId: INVITEE_USER_ID, status: WorkspaceInvitationStatus.ACCEPTED });
      mockRepo.findWorkspaceMembership.mockResolvedValue(null);
      mockRepo.linkInvitee.mockResolvedValue({ count: 1 });

      const result = await service.respondToInvitation(
        INVITEE_USER_ID,
        INVITATION_ID,
        { status: WorkspaceInvitationStatus.ACCEPTED },
      );

      expect(mockRepo.linkInvitee).toHaveBeenCalledWith(
        INVITATION_ID,
        INVITEE_USER_ID,
        expect.objectContaining({ _isTx: true }),
      );
      expect(mockRepo.createWorkspaceMembership).toHaveBeenCalledWith(
        { workspaceId: WORKSPACE_ID, userId: INVITEE_USER_ID, role: WorkspaceRole.EDITOR },
        expect.anything(),
      );
      expect(result.status).toBe(WorkspaceInvitationStatus.ACCEPTED);
    });

    it("rejects an account whose email does not match an unlinked invitation", async () => {
      mockRepo.findById.mockResolvedValue(makeFakeInvitation({ inviteeId: null }));
      mockRepo.findUserById.mockResolvedValue({ id: OWNER_USER_ID, email: "alice@example.com" });

      await expect(
        service.respondToInvitation(OWNER_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.ACCEPTED,
        }),
      ).rejects.toThrow("You are not authorized to respond to this invitation");
      expect(mockRepo.linkInvitee).not.toHaveBeenCalled();
      expect(mockRepo.createWorkspaceMembership).not.toHaveBeenCalled();
    });

    it("rejects a different account even if its email matches when the invitation is already linked", async () => {
      mockRepo.findById.mockResolvedValue(makeFakeInvitation());
      mockRepo.findUserById.mockResolvedValue({ id: OWNER_USER_ID, email: INVITEE_EMAIL });

      await expect(
        service.respondToInvitation(OWNER_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.DECLINED,
        }),
      ).rejects.toThrow(ForbiddenError);
      expect(mockRepo.updateStatusIfPendingAndNotExpired).not.toHaveBeenCalled();
    });

    it("declines invitation: conditionally updates status to DECLINED without membership creation", async () => {
      const invitation = makeFakeInvitation();
      mockRepo.findById
        .mockResolvedValueOnce(invitation)
        .mockResolvedValueOnce({
          ...invitation,
          status: WorkspaceInvitationStatus.DECLINED,
        });

      mockRepo.updateStatusIfPendingAndNotExpired.mockResolvedValue({ count: 1 });

      const result = await service.respondToInvitation(
        INVITEE_USER_ID,
        INVITATION_ID,
        { status: WorkspaceInvitationStatus.DECLINED },
      );

      expect(mockDb.$transaction).not.toHaveBeenCalled();
      expect(mockRepo.createWorkspaceMembership).not.toHaveBeenCalled();
      expect(mockRepo.updateStatusIfPendingAndNotExpired).toHaveBeenCalledWith(
        INVITATION_ID,
        WorkspaceInvitationStatus.DECLINED,
      );
      expect(result.status).toBe(WorkspaceInvitationStatus.DECLINED);
    });

    it("rejects if invitation not found", async () => {
      mockRepo.findById.mockResolvedValue(null);

      await expect(
        service.respondToInvitation(INVITEE_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.ACCEPTED,
        }),
      ).rejects.toThrow(NotFoundError);
    });

    it("rejects if actor is not the intended invitee (Requirement 2)", async () => {
      mockRepo.findById.mockResolvedValue(makeFakeInvitation());
      mockRepo.findUserById.mockResolvedValue({ id: OWNER_USER_ID, email: "alice@example.com" });

      await expect(
        service.respondToInvitation(OWNER_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.ACCEPTED,
        }),
      ).rejects.toThrow("You are not authorized to respond to this invitation");
    });

    it("marks expired invitation as EXPIRED and rejects with BadRequestError (Requirement 3)", async () => {
      const expiredInvitation = makeFakeInvitation({
        expiresAt: new Date(Date.now() - 10000),
      });
      mockRepo.findById.mockResolvedValue(expiredInvitation);

      await expect(
        service.respondToInvitation(INVITEE_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.ACCEPTED,
        }),
      ).rejects.toThrow("Invitation has expired");

      expect(mockRepo.updateStatusIfPending).toHaveBeenCalledWith(
        INVITATION_ID,
        WorkspaceInvitationStatus.EXPIRED,
      );
    });

    it("rejects declining an expired invitation and updates status to EXPIRED (Requirement 3)", async () => {
      const expiredInvitation = makeFakeInvitation({
        expiresAt: new Date(Date.now() - 10000),
      });
      mockRepo.findById.mockResolvedValue(expiredInvitation);

      await expect(
        service.respondToInvitation(INVITEE_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.DECLINED,
        }),
      ).rejects.toThrow("Invitation has expired");

      expect(mockRepo.updateStatusIfPending).toHaveBeenCalledWith(
        INVITATION_ID,
        WorkspaceInvitationStatus.EXPIRED,
      );
    });

    it("checks status before expiration and produces descriptive error if already non-pending (Requirement 6)", async () => {
      const alreadyAccepted = makeFakeInvitation({
        status: WorkspaceInvitationStatus.ACCEPTED,
        expiresAt: new Date(Date.now() - 50000), // even if expired!
      });
      mockRepo.findById.mockResolvedValue(alreadyAccepted);

      await expect(
        service.respondToInvitation(INVITEE_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.ACCEPTED,
        }),
      ).rejects.toThrow("Invitation is already accepted");

      expect(mockRepo.updateStatusIfPending).not.toHaveBeenCalled();
    });

    it("rejects with ConflictError if competing action modifies expired invitation during expiry update", async () => {
      const expiredInvitation = makeFakeInvitation({
        expiresAt: new Date(Date.now() - 10000),
      });
      mockRepo.findById.mockResolvedValue(expiredInvitation);
      mockRepo.updateStatusIfPending.mockResolvedValue({ count: 0 }); // concurrent modification

      await expect(
        service.respondToInvitation(INVITEE_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.ACCEPTED,
        }),
      ).rejects.toThrow(ConflictError);
    });

    it("rejects with ConflictError when competing action claims the invitation during accept", async () => {
      const invitation = makeFakeInvitation();
      mockRepo.findById
        .mockResolvedValueOnce(invitation)
        .mockResolvedValueOnce({
          ...invitation,
          status: WorkspaceInvitationStatus.ACCEPTED,
        });
      mockRepo.updateStatusIfPendingAndNotExpired.mockResolvedValue({ count: 0 }); // won by another request

      await expect(
        service.respondToInvitation(INVITEE_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.ACCEPTED,
        }),
      ).rejects.toThrow(ConflictError);

      expect(mockRepo.createWorkspaceMembership).not.toHaveBeenCalled();
    });

    it("rejects with ConflictError when competing action claims the invitation during decline", async () => {
      const invitation = makeFakeInvitation();
      mockRepo.findById
        .mockResolvedValueOnce(invitation)
        .mockResolvedValueOnce({
          ...invitation,
          status: WorkspaceInvitationStatus.DECLINED,
        });
      mockRepo.updateStatusIfPendingAndNotExpired.mockResolvedValue({ count: 0 });

      await expect(
        service.respondToInvitation(INVITEE_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.DECLINED,
        }),
      ).rejects.toThrow(ConflictError);
    });

    it("rejects with BadRequestError when invitation expires before conditional acceptance update and transitions it to EXPIRED", async () => {
      const initiallyPending = makeFakeInvitation({
        expiresAt: new Date(Date.now() + 500),
      });
      const nowExpired = makeFakeInvitation({
        expiresAt: new Date(Date.now() - 1000),
      });

      mockRepo.findById
        .mockResolvedValueOnce(initiallyPending)
        .mockResolvedValueOnce(nowExpired);

      mockRepo.updateStatusIfPendingAndNotExpired.mockResolvedValue({ count: 0 });
      mockRepo.updateStatusIfPending.mockResolvedValue({ count: 1 });

      const promise = service.respondToInvitation(INVITEE_USER_ID, INVITATION_ID, {
        status: WorkspaceInvitationStatus.ACCEPTED,
      });
      await expect(promise).rejects.toBeInstanceOf(BadRequestError);
      await expect(promise).rejects.toThrow("Invitation has expired");

      // DATA-06: the expiration branch must not reject the transaction (which would roll back the
      // EXPIRED update). The callback resolves with the expired sentinel, the transaction commits,
      // and the BadRequestError is thrown only after it resolved.
      expect(mockDb.$transaction).toHaveBeenCalledTimes(1);
      const transactionOutcome = mockDb.$transaction.mock.results[0]!.value as Promise<unknown>;
      await expect(transactionOutcome).resolves.toBeTypeOf("symbol");
      expect(((await transactionOutcome) as symbol).description).toBe("INVITATION_EXPIRED");

      expect(mockRepo.updateStatusIfPendingAndNotExpired).toHaveBeenCalledWith(
        INVITATION_ID,
        WorkspaceInvitationStatus.ACCEPTED,
        expect.anything(),
      );
      // The EXPIRED update is still issued through the transaction client
      expect(mockRepo.updateStatusIfPending).toHaveBeenCalledWith(
        INVITATION_ID,
        WorkspaceInvitationStatus.EXPIRED,
        expect.objectContaining({ _isTx: true }),
      );
      expect(mockRepo.linkInvitee).not.toHaveBeenCalled();
      expect(mockRepo.createWorkspaceMembership).not.toHaveBeenCalled();
    });

    it("rejects with BadRequestError when invitation expires before conditional decline update and transitions it to EXPIRED", async () => {
      const initiallyPending = makeFakeInvitation({
        expiresAt: new Date(Date.now() + 500),
      });
      const nowExpired = makeFakeInvitation({
        expiresAt: new Date(Date.now() - 1000),
      });

      mockRepo.findById
        .mockResolvedValueOnce(initiallyPending)
        .mockResolvedValueOnce(nowExpired);

      mockRepo.updateStatusIfPendingAndNotExpired.mockResolvedValue({ count: 0 });
      mockRepo.updateStatusIfPending.mockResolvedValue({ count: 1 });

      await expect(
        service.respondToInvitation(INVITEE_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.DECLINED,
        }),
      ).rejects.toThrow("Invitation has expired");

      expect(mockRepo.updateStatusIfPendingAndNotExpired).toHaveBeenCalledWith(
        INVITATION_ID,
        WorkspaceInvitationStatus.DECLINED,
      );
      expect(mockRepo.updateStatusIfPending).toHaveBeenCalledWith(
        INVITATION_ID,
        WorkspaceInvitationStatus.EXPIRED,
      );
    });

    it("rolls back acceptance transaction if membership creation fails (Requirement 5)", async () => {
      const invitation = makeFakeInvitation();
      mockRepo.findById.mockResolvedValue(invitation);
      mockRepo.updateStatusIfPending.mockResolvedValue({ count: 1 });
      mockRepo.findWorkspaceMembership.mockResolvedValue(null);

      const dbError = new Error("Database foreign key violation");
      mockRepo.createWorkspaceMembership.mockRejectedValue(dbError);

      await expect(
        service.respondToInvitation(INVITEE_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.ACCEPTED,
        }),
      ).rejects.toThrow("Database foreign key violation");
    });

    it("rejects acceptance if user is already a member within the transaction (Requirement 6)", async () => {
      const invitation = makeFakeInvitation();
      mockRepo.findById.mockResolvedValue(invitation);
      mockRepo.updateStatusIfPending.mockResolvedValue({ count: 1 });
      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-existing",
        role: WorkspaceRole.VIEWER,
      });

      await expect(
        service.respondToInvitation(INVITEE_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.ACCEPTED,
        }),
      ).rejects.toThrow("User is already a member of this workspace");

      expect(mockRepo.createWorkspaceMembership).not.toHaveBeenCalled();
    });

    it("handles concurrent membership creation during accept by catching P2002 and throwing ConflictError (Requirement 6)", async () => {
      const invitation = makeFakeInvitation();
      mockRepo.findById.mockResolvedValue(invitation);
      mockRepo.updateStatusIfPending.mockResolvedValue({ count: 1 });
      mockRepo.findWorkspaceMembership.mockResolvedValue(null);

      mockRepo.createWorkspaceMembership.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
          code: "P2002",
          clientVersion: "7.10.0",
        }),
      );

      await expect(
        service.respondToInvitation(INVITEE_USER_ID, INVITATION_ID, {
          status: WorkspaceInvitationStatus.ACCEPTED,
        }),
      ).rejects.toThrow("User is already a member of this workspace");
    });
  });

  describe("cancelInvitation()", () => {
    it("allows OWNER or ADMIN to cancel a pending invitation (Requirement 8)", async () => {
      const invitation = makeFakeInvitation();
      mockRepo.findById
        .mockResolvedValueOnce(invitation)
        .mockResolvedValueOnce({
          ...invitation,
          status: WorkspaceInvitationStatus.CANCELLED,
        });

      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-owner",
        role: WorkspaceRole.OWNER,
      });
      mockRepo.updateStatusIfPendingAndNotExpired.mockResolvedValue({ count: 1 });

      const result = await service.cancelInvitation(
        OWNER_USER_ID,
        INVITATION_ID,
      );

      expect(mockRepo.updateStatusIfPendingAndNotExpired).toHaveBeenCalledWith(
        INVITATION_ID,
        WorkspaceInvitationStatus.CANCELLED,
      );
      expect(result.status).toBe(WorkspaceInvitationStatus.CANCELLED);
    });

    it("allows ADMIN to cancel a pending invitation", async () => {
      const invitation = makeFakeInvitation();
      mockRepo.findById
        .mockResolvedValueOnce(invitation)
        .mockResolvedValueOnce({
          ...invitation,
          status: WorkspaceInvitationStatus.CANCELLED,
        });

      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-admin",
        role: WorkspaceRole.ADMIN,
      });
      mockRepo.updateStatusIfPendingAndNotExpired.mockResolvedValue({ count: 1 });

      const result = await service.cancelInvitation(
        ADMIN_USER_ID,
        INVITATION_ID,
      );

      expect(mockRepo.updateStatusIfPendingAndNotExpired).toHaveBeenCalledWith(
        INVITATION_ID,
        WorkspaceInvitationStatus.CANCELLED,
      );
      expect(result.status).toBe(WorkspaceInvitationStatus.CANCELLED);
    });

    it("rejects non-owner/non-admin with ForbiddenError (Requirement 8)", async () => {
      mockRepo.findById.mockResolvedValue(makeFakeInvitation());
      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-viewer",
        role: WorkspaceRole.VIEWER,
      });

      await expect(
        service.cancelInvitation(VIEWER_USER_ID, INVITATION_ID),
      ).rejects.toThrow(ForbiddenError);

      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-editor",
        role: WorkspaceRole.EDITOR,
      });

      await expect(
        service.cancelInvitation(EDITOR_USER_ID, INVITATION_ID),
      ).rejects.toThrow(ForbiddenError);
    });

    it("rejects cancelling when actor is not a member of the workspace with NotFoundError", async () => {
      mockRepo.findById.mockResolvedValue(makeFakeInvitation());
      mockRepo.findWorkspaceMembership.mockResolvedValue(null);

      await expect(
        service.cancelInvitation("other-user-id", INVITATION_ID),
      ).rejects.toThrow(NotFoundError);
    });

    it("rejects cancelling an already cancelled or non-pending invitation", async () => {
      mockRepo.findById.mockResolvedValue(
        makeFakeInvitation({ status: WorkspaceInvitationStatus.ACCEPTED }),
      );
      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-admin",
        role: WorkspaceRole.ADMIN,
      });

      await expect(
        service.cancelInvitation(ADMIN_USER_ID, INVITATION_ID),
      ).rejects.toThrow(BadRequestError);

      expect(mockRepo.updateStatusIfPending).not.toHaveBeenCalled();
      expect(mockRepo.updateStatusIfPendingAndNotExpired).not.toHaveBeenCalled();
    });

    it("rejects cancelling an expired invitation and updates status to EXPIRED (Requirement 3)", async () => {
      mockRepo.findById.mockResolvedValue(
        makeFakeInvitation({
          expiresAt: new Date(Date.now() - 5000),
          status: WorkspaceInvitationStatus.PENDING,
        }),
      );
      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-owner",
        role: WorkspaceRole.OWNER,
      });

      await expect(
        service.cancelInvitation(OWNER_USER_ID, INVITATION_ID),
      ).rejects.toThrow("Cannot cancel an expired invitation");

      expect(mockRepo.updateStatusIfPending).toHaveBeenCalledWith(
        INVITATION_ID,
        WorkspaceInvitationStatus.EXPIRED,
      );
    });

    it("rejects with ConflictError when competing action claims the invitation during cancel (Requirement 4)", async () => {
      const invitation = makeFakeInvitation();
      mockRepo.findById
        .mockResolvedValueOnce(invitation)
        .mockResolvedValueOnce({
          ...invitation,
          status: WorkspaceInvitationStatus.ACCEPTED,
        });
      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-owner",
        role: WorkspaceRole.OWNER,
      });
      mockRepo.updateStatusIfPendingAndNotExpired.mockResolvedValue({ count: 0 });

      await expect(
        service.cancelInvitation(OWNER_USER_ID, INVITATION_ID),
      ).rejects.toThrow(ConflictError);
    });

    it("rejects with BadRequestError when invitation expires between initial check and conditional update and transitions it to EXPIRED", async () => {
      const initiallyPending = makeFakeInvitation({
        expiresAt: new Date(Date.now() + 500),
      });
      const nowExpired = makeFakeInvitation({
        expiresAt: new Date(Date.now() - 1000),
        status: WorkspaceInvitationStatus.PENDING,
      });

      mockRepo.findById
        .mockResolvedValueOnce(initiallyPending)
        .mockResolvedValueOnce(nowExpired);

      mockRepo.findWorkspaceMembership.mockResolvedValue({
        id: "mem-owner",
        role: WorkspaceRole.OWNER,
      });

      mockRepo.updateStatusIfPendingAndNotExpired.mockResolvedValue({ count: 0 });
      mockRepo.updateStatusIfPending.mockResolvedValue({ count: 1 });

      await expect(
        service.cancelInvitation(OWNER_USER_ID, INVITATION_ID),
      ).rejects.toThrow("Cannot cancel an expired invitation");

      expect(mockRepo.updateStatusIfPendingAndNotExpired).toHaveBeenCalledWith(
        INVITATION_ID,
        WorkspaceInvitationStatus.CANCELLED,
      );
      expect(mockRepo.updateStatusIfPending).toHaveBeenCalledWith(
        INVITATION_ID,
        WorkspaceInvitationStatus.EXPIRED,
      );
    });
  });

  // RT-02: post-commit realtime push of the WORKSPACE_INVITATION_RECEIVED notification
  describe("createInvitation() — RT-02 notification:created push", () => {
    const validPayload = {
      workspaceId: WORKSPACE_ID,
      email: INVITEE_EMAIL,
      role: WorkspaceRole.EDITOR,
    };

    const persistedNotification = {
      id: "88888888-8888-4888-8888-888888888888",
      eventType: NotificationEventType.WORKSPACE_INVITATION_RECEIVED,
      recipientId: INVITEE_USER_ID,
      actorId: OWNER_USER_ID,
      workspaceId: WORKSPACE_ID,
      documentId: null,
      data: {
        invitationId: INVITATION_ID,
        workspaceName: "Engineering Team",
        role: WorkspaceRole.EDITOR,
      },
      readAt: null,
      createdAt: new Date(),
      actor: { id: OWNER_USER_ID, name: "Alice Owner" },
    };

    function arrangeRegisteredInvitee() {
      mockRepo.findWorkspaceMembership
        .mockResolvedValueOnce({ id: "mem-owner", role: WorkspaceRole.OWNER })
        .mockResolvedValueOnce(null) // pre-check: not a member
        .mockResolvedValueOnce(null); // in-tx re-check: not a member
      mockRepo.findUserByEmail.mockResolvedValue({
        id: INVITEE_USER_ID,
        email: INVITEE_EMAIL,
        name: "Bob Invitee",
      });
      mockRepo.findPendingInvitation.mockResolvedValue(null);
      mockRepo.createInvitation.mockResolvedValue(makeFakeInvitation());
    }

    it("emits the persisted notification once, after the transaction commits; response unchanged", async () => {
      arrangeRegisteredInvitee();
      mockNotifService.createNotification.mockResolvedValueOnce(persistedNotification);
      const steps: string[] = [];
      mockDb.$transaction.mockImplementation(async (callback) => {
        steps.push("transaction:start");
        const txResult = await callback({ _isTx: true });
        steps.push("transaction:commit");
        return txResult;
      });
      mockNotificationEmitter.emitNotificationsCreated.mockImplementation(() => {
        steps.push("emitter:emitNotificationsCreated");
      });

      const result = await service.createInvitation(OWNER_USER_ID, validPayload);

      expect(mockNotificationEmitter.emitNotificationsCreated).toHaveBeenCalledTimes(1);
      expect(mockNotificationEmitter.emitNotificationsCreated).toHaveBeenCalledWith([
        persistedNotification,
      ]);
      expect(steps).toEqual([
        "transaction:start",
        "transaction:commit",
        "emitter:emitNotificationsCreated",
      ]);
      // Response contract unchanged: the invitation DTO only
      expect(result).not.toHaveProperty("notification");
      expect(result).not.toHaveProperty("invitation");
      expect(result.id).toBe(INVITATION_ID);
      expect(result.status).toBe(WorkspaceInvitationStatus.PENDING);
    });

    it("does not emit for an unregistered invitee (no notification is created)", async () => {
      mockRepo.findWorkspaceMembership.mockResolvedValueOnce({
        id: "mem-owner",
        role: WorkspaceRole.OWNER,
      });
      mockRepo.findUserByEmail.mockResolvedValue(null);
      mockRepo.findPendingInvitation.mockResolvedValue(null);
      mockRepo.createInvitation.mockResolvedValue(makeFakeInvitation({ inviteeId: null }));

      const result = await service.createInvitation(OWNER_USER_ID, validPayload);

      expect(result.id).toBe(INVITATION_ID);
      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });

    it("does not emit when createNotification returns null", async () => {
      arrangeRegisteredInvitee();
      mockNotifService.createNotification.mockResolvedValueOnce(null);

      await service.createInvitation(OWNER_USER_ID, validPayload);

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });

    it("does not emit when the transaction rejects after the notification was created", async () => {
      arrangeRegisteredInvitee();
      mockNotifService.createNotification.mockResolvedValueOnce(persistedNotification);
      mockDb.$transaction.mockImplementation(async (callback) => {
        await callback({ _isTx: true });
        throw new Error("commit failed");
      });

      await expect(
        service.createInvitation(OWNER_USER_ID, validPayload),
      ).rejects.toThrow("commit failed");

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });

    it("does not emit when the transaction fails with P2002 (mapped to 409 by the existing catch)", async () => {
      arrangeRegisteredInvitee();
      mockNotifService.createNotification.mockResolvedValueOnce(persistedNotification);
      mockDb.$transaction.mockImplementation(async (callback) => {
        await callback({ _isTx: true });
        throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
          code: "P2002",
          clientVersion: "7.10.0",
        });
      });

      await expect(
        service.createInvitation(OWNER_USER_ID, validPayload),
      ).rejects.toThrow(ConflictError);

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });

    // NOTIF-02: an internal notification validation failure aborts the creation as a 500
    it("rejects with InternalNotificationValidationError (not mapped to 409) and emits nothing", async () => {
      arrangeRegisteredInvitee();
      const internalError = new InternalNotificationValidationError();
      mockNotifService.createNotification.mockRejectedValueOnce(internalError);

      const promise = service.createInvitation(OWNER_USER_ID, validPayload);

      await expect(promise).rejects.toBe(internalError);
      await expect(promise).rejects.toMatchObject({ statusCode: 500 });
      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });
  });
});
