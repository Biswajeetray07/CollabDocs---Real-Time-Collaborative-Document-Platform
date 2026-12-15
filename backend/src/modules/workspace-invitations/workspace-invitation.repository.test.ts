import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  WorkspaceInvitationRepository,
  WORKSPACE_INVITATION_INCLUDE,
} from "./workspace-invitation.repository.js";
import {
  WorkspaceRole,
  WorkspaceInvitationStatus,
} from "../../generated/prisma/client.js";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const INVITER_ID = "22222222-2222-4222-8222-222222222222";
const INVITEE_ID = "33333333-3333-4333-8333-333333333333";
const INVITATION_ID = "44444444-4444-4444-8444-444444444444";
const USER_EMAIL = "invitee@example.com";

describe("WorkspaceInvitationRepository", () => {
  let repository: WorkspaceInvitationRepository;
  let mockClient: {
    workspaceMembership: {
      findUnique: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
    };
    user: {
      findUnique: ReturnType<typeof vi.fn>;
    };
    workspaceInvitation: {
      create: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
  };

  beforeEach(() => {
    vi.resetAllMocks();
    mockClient = {
      workspaceMembership: {
        findUnique: vi.fn(),
        create: vi.fn(),
      },
      user: {
        findUnique: vi.fn(),
      },
      workspaceInvitation: {
        create: vi.fn(),
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn(),
        updateMany: vi.fn(),
      },
    };
    repository = new WorkspaceInvitationRepository();
  });

  describe("findWorkspaceMembership()", () => {
    it("looks up membership via composite unique key (workspaceId_userId)", async () => {
      const mockMembership = {
        id: "mem-1",
        workspaceId: WORKSPACE_ID,
        userId: INVITEE_ID,
        role: WorkspaceRole.VIEWER,
      };
      mockClient.workspaceMembership.findUnique.mockResolvedValue(mockMembership);

      const result = await repository.findWorkspaceMembership(
        WORKSPACE_ID,
        INVITEE_ID,
        mockClient as any,
      );

      expect(mockClient.workspaceMembership.findUnique).toHaveBeenCalledWith({
        where: {
          workspaceId_userId: {
            workspaceId: WORKSPACE_ID,
            userId: INVITEE_ID,
          },
        },
      });
      expect(result).toEqual(mockMembership);
    });
  });

  describe("findUserByEmail()", () => {
    it("looks up user by normalized email", async () => {
      const mockUser = {
        id: INVITEE_ID,
        email: USER_EMAIL,
        name: "Test Invitee",
      };
      mockClient.user.findUnique.mockResolvedValue(mockUser);

      const result = await repository.findUserByEmail(
        USER_EMAIL,
        mockClient as any,
      );

      expect(mockClient.user.findUnique).toHaveBeenCalledWith({
        where: { email: USER_EMAIL },
      });
      expect(result).toEqual(mockUser);
    });
  });

  describe("createInvitation()", () => {
    it("creates an invitation with relations included", async () => {
      const expiresAt = new Date("2026-11-03T18:00:00.000Z");
      const mockCreated = {
        id: INVITATION_ID,
        workspaceId: WORKSPACE_ID,
        inviterId: INVITER_ID,
        inviteeId: INVITEE_ID,
        inviteeEmail: USER_EMAIL,
        role: WorkspaceRole.EDITOR,
        status: WorkspaceInvitationStatus.PENDING,
        expiresAt,
        createdAt: new Date(),
        updatedAt: new Date(),
        workspace: { id: WORKSPACE_ID, name: "Engineering" },
        inviter: { id: INVITER_ID, name: "Alice", email: "alice@example.com" },
      };
      mockClient.workspaceInvitation.create.mockResolvedValue(mockCreated);

      const result = await repository.createInvitation(
        {
          workspaceId: WORKSPACE_ID,
          inviterId: INVITER_ID,
          inviteeId: INVITEE_ID,
          inviteeEmail: USER_EMAIL,
          role: WorkspaceRole.EDITOR,
          expiresAt,
        },
        mockClient as any,
      );

      expect(mockClient.workspaceInvitation.create).toHaveBeenCalledWith({
        data: {
          workspaceId: WORKSPACE_ID,
          inviterId: INVITER_ID,
          inviteeId: INVITEE_ID,
          inviteeEmail: USER_EMAIL,
          role: WorkspaceRole.EDITOR,
          expiresAt,
        },
        include: WORKSPACE_INVITATION_INCLUDE,
      });
      expect(result).toEqual(mockCreated);
    });

    it("creates an invitation for an unregistered email with no linked account", async () => {
      const expiresAt = new Date("2026-11-03T18:00:00.000Z");
      mockClient.workspaceInvitation.create.mockResolvedValue({ id: INVITATION_ID });

      await repository.createInvitation(
        {
          workspaceId: WORKSPACE_ID,
          inviterId: INVITER_ID,
          inviteeId: null,
          inviteeEmail: USER_EMAIL,
          role: WorkspaceRole.VIEWER,
          expiresAt,
        },
        mockClient as any,
      );

      expect(mockClient.workspaceInvitation.create).toHaveBeenCalledWith({
        data: {
          workspaceId: WORKSPACE_ID,
          inviterId: INVITER_ID,
          inviteeId: null,
          inviteeEmail: USER_EMAIL,
          role: WorkspaceRole.VIEWER,
          expiresAt,
        },
        include: WORKSPACE_INVITATION_INCLUDE,
      });
    });

    it("never joins the invitee account into invitation records", () => {
      expect(Object.keys(WORKSPACE_INVITATION_INCLUDE)).toEqual(["workspace", "inviter"]);
    });
  });

  describe("findUserById()", () => {
    it("selects only id and email", async () => {
      mockClient.user.findUnique.mockResolvedValue({ id: INVITEE_ID, email: USER_EMAIL });

      const result = await repository.findUserById(INVITEE_ID, mockClient as any);

      expect(mockClient.user.findUnique).toHaveBeenCalledWith({
        where: { id: INVITEE_ID },
        select: { id: true, email: true },
      });
      expect(result).toEqual({ id: INVITEE_ID, email: USER_EMAIL });
    });
  });

  describe("linkInvitee()", () => {
    it("links the accepting account only when the invitation is not yet linked", async () => {
      mockClient.workspaceInvitation.updateMany.mockResolvedValue({ count: 1 });

      const result = await repository.linkInvitee(INVITATION_ID, INVITEE_ID, mockClient as any);

      expect(mockClient.workspaceInvitation.updateMany).toHaveBeenCalledWith({
        where: { id: INVITATION_ID, inviteeId: null },
        data: { inviteeId: INVITEE_ID },
      });
      expect(result).toEqual({ count: 1 });
    });
  });

  describe("findById()", () => {
    it("retrieves an invitation with standard relations", async () => {
      const mockInvitation = {
        id: INVITATION_ID,
        workspaceId: WORKSPACE_ID,
        inviterId: INVITER_ID,
        inviteeId: INVITEE_ID,
        role: WorkspaceRole.VIEWER,
        status: WorkspaceInvitationStatus.PENDING,
      };
      mockClient.workspaceInvitation.findUnique.mockResolvedValue(mockInvitation);

      const result = await repository.findById(INVITATION_ID, mockClient as any);

      expect(mockClient.workspaceInvitation.findUnique).toHaveBeenCalledWith({
        where: { id: INVITATION_ID },
        include: WORKSPACE_INVITATION_INCLUDE,
      });
      expect(result).toEqual(mockInvitation);
    });
  });

  describe("findPendingInvitation()", () => {
    it("looks up existing pending invitation for workspace and invitee email", async () => {
      const mockInvitation = {
        id: INVITATION_ID,
        workspaceId: WORKSPACE_ID,
        inviteeEmail: USER_EMAIL,
        status: WorkspaceInvitationStatus.PENDING,
      };
      mockClient.workspaceInvitation.findFirst.mockResolvedValue(mockInvitation);

      const result = await repository.findPendingInvitation(
        WORKSPACE_ID,
        USER_EMAIL,
        mockClient as any,
      );

      expect(mockClient.workspaceInvitation.findFirst).toHaveBeenCalledWith({
        where: {
          workspaceId: WORKSPACE_ID,
          inviteeEmail: USER_EMAIL,
          status: WorkspaceInvitationStatus.PENDING,
        },
        include: WORKSPACE_INVITATION_INCLUDE,
      });
      expect(result).toEqual(mockInvitation);
    });
  });

  describe("listReceivedInvitations()", () => {
    it("filters by invitee email, active PENDING status with expiresAt > now, and applies pagination", async () => {
      mockClient.workspaceInvitation.findMany.mockResolvedValue([]);

      await repository.listReceivedInvitations(
        USER_EMAIL,
        {
          status: WorkspaceInvitationStatus.PENDING,
          limit: 10,
          offset: 20,
        },
        mockClient as any,
      );

      expect(mockClient.workspaceInvitation.findMany).toHaveBeenCalledWith({
        where: {
          inviteeEmail: USER_EMAIL,
          status: WorkspaceInvitationStatus.PENDING,
          expiresAt: { gt: expect.any(Date) },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 10,
        skip: 20,
        include: WORKSPACE_INVITATION_INCLUDE,
      });
    });

    it("filters by EXPIRED status including both marked EXPIRED and past-due PENDING invitations", async () => {
      mockClient.workspaceInvitation.findMany.mockResolvedValue([]);

      await repository.listReceivedInvitations(
        USER_EMAIL,
        {
          status: WorkspaceInvitationStatus.EXPIRED,
          limit: 10,
          offset: 0,
        },
        mockClient as any,
      );

      expect(mockClient.workspaceInvitation.findMany).toHaveBeenCalledWith({
        where: {
          inviteeEmail: USER_EMAIL,
          OR: [
            { status: WorkspaceInvitationStatus.EXPIRED },
            {
              status: WorkspaceInvitationStatus.PENDING,
              expiresAt: { lte: expect.any(Date) },
            },
          ],
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 10,
        skip: 0,
        include: WORKSPACE_INVITATION_INCLUDE,
      });
    });
  });

  describe("listWorkspaceInvitations()", () => {
    it("filters by workspaceId, optional status, and applies pagination", async () => {
      mockClient.workspaceInvitation.findMany.mockResolvedValue([]);

      await repository.listWorkspaceInvitations(
        WORKSPACE_ID,
        {
          limit: 25,
          offset: 0,
        },
        mockClient as any,
      );

      expect(mockClient.workspaceInvitation.findMany).toHaveBeenCalledWith({
        where: {
          workspaceId: WORKSPACE_ID,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 25,
        skip: 0,
        include: WORKSPACE_INVITATION_INCLUDE,
      });
    });

    it("orders deterministically with an id tie-breaker and keeps status filtering and pagination (API-03B)", async () => {
      mockClient.workspaceInvitation.findMany.mockResolvedValue([]);

      await repository.listWorkspaceInvitations(
        WORKSPACE_ID,
        {
          status: WorkspaceInvitationStatus.ACCEPTED,
          limit: 5,
          offset: 15,
        },
        mockClient as any,
      );

      expect(mockClient.workspaceInvitation.findMany).toHaveBeenCalledWith({
        where: {
          workspaceId: WORKSPACE_ID,
          status: WorkspaceInvitationStatus.ACCEPTED,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 5,
        skip: 15,
        include: WORKSPACE_INVITATION_INCLUDE,
      });
    });
  });

  describe("invitation list ordering (API-03B)", () => {
    const EXPECTED_ORDER = [{ createdAt: "desc" }, { id: "desc" }];

    it.each([
      [
        "listReceivedInvitations",
        () => repository.listReceivedInvitations(USER_EMAIL, { limit: 20, offset: 0 }, mockClient as any),
      ],
      [
        "listWorkspaceInvitations",
        () => repository.listWorkspaceInvitations(WORKSPACE_ID, { limit: 20, offset: 0 }, mockClient as any),
      ],
    ])("%s passes createdAt desc then id desc to Prisma", async (_name, list) => {
      mockClient.workspaceInvitation.findMany.mockResolvedValue([]);

      await list();

      expect(mockClient.workspaceInvitation.findMany).toHaveBeenCalledTimes(1);
      const [query] = mockClient.workspaceInvitation.findMany.mock.calls[0];
      expect(query.orderBy).toEqual(EXPECTED_ORDER);
      expect(query).toMatchObject({ take: 20, skip: 0 });
    });
  });

  describe("updateStatusIfPending()", () => {
    it("conditionally updates status only when currently PENDING and returns BatchPayload count", async () => {
      mockClient.workspaceInvitation.updateMany.mockResolvedValue({ count: 1 });

      const result = await repository.updateStatusIfPending(
        INVITATION_ID,
        WorkspaceInvitationStatus.ACCEPTED,
        mockClient as any,
      );

      expect(mockClient.workspaceInvitation.updateMany).toHaveBeenCalledWith({
        where: {
          id: INVITATION_ID,
          status: WorkspaceInvitationStatus.PENDING,
        },
        data: { status: WorkspaceInvitationStatus.ACCEPTED },
      });
      expect(result).toEqual({ count: 1 });
    });

    it("includes expiresAt: { gt: now } condition when notExpired option is true", async () => {
      mockClient.workspaceInvitation.updateMany.mockResolvedValue({ count: 1 });

      const result = await repository.updateStatusIfPending(
        INVITATION_ID,
        WorkspaceInvitationStatus.ACCEPTED,
        mockClient as any,
        { notExpired: true },
      );

      expect(mockClient.workspaceInvitation.updateMany).toHaveBeenCalledWith({
        where: {
          id: INVITATION_ID,
          status: WorkspaceInvitationStatus.PENDING,
          expiresAt: { gt: expect.any(Date) },
        },
        data: { status: WorkspaceInvitationStatus.ACCEPTED },
      });
      expect(result).toEqual({ count: 1 });
    });
  });

  describe("updateStatusIfPendingAndNotExpired()", () => {
    it("delegates to updateStatusIfPending with notExpired: true", async () => {
      mockClient.workspaceInvitation.updateMany.mockResolvedValue({ count: 1 });

      const result = await repository.updateStatusIfPendingAndNotExpired(
        INVITATION_ID,
        WorkspaceInvitationStatus.DECLINED,
        mockClient as any,
      );

      expect(mockClient.workspaceInvitation.updateMany).toHaveBeenCalledWith({
        where: {
          id: INVITATION_ID,
          status: WorkspaceInvitationStatus.PENDING,
          expiresAt: { gt: expect.any(Date) },
        },
        data: { status: WorkspaceInvitationStatus.DECLINED },
      });
      expect(result).toEqual({ count: 1 });
    });
  });

  describe("createWorkspaceMembership()", () => {
    it("creates workspace membership using supplied transaction client", async () => {
      const mockMembership = {
        id: "mem-new",
        workspaceId: WORKSPACE_ID,
        userId: INVITEE_ID,
        role: WorkspaceRole.EDITOR,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockClient.workspaceMembership.create.mockResolvedValue(mockMembership);

      const result = await repository.createWorkspaceMembership(
        {
          workspaceId: WORKSPACE_ID,
          userId: INVITEE_ID,
          role: WorkspaceRole.EDITOR,
        },
        mockClient as any,
      );

      expect(mockClient.workspaceMembership.create).toHaveBeenCalledWith({
        data: {
          workspaceId: WORKSPACE_ID,
          userId: INVITEE_ID,
          role: WorkspaceRole.EDITOR,
        },
      });
      expect(result).toEqual(mockMembership);
    });
  });
});
