import { describe, it, expect, vi, beforeEach } from "vitest";
import { MembershipRepository } from "./membership.repository.js";
import { WorkspaceRole } from "../../generated/prisma/client.js";
import { ConflictError, NotFoundError } from "../../errors/app.error.js";

describe("MembershipRepository Concurrency Guards", () => {
  let repository: MembershipRepository;
  let mockClient: any;

  beforeEach(() => {
    vi.resetAllMocks();
    mockClient = {
      workspaceMembership: {
        updateMany: vi.fn(),
        findUnique: vi.fn(),
        findMany: vi.fn(),
        deleteMany: vi.fn(),
      },
    };
    repository = new MembershipRepository();
  });

  describe("transferOwnership()", () => {
    const WORKSPACE_ID = "ws-1";
    const OWNER_MEM_ID = "mem-owner";
    const TARGET_MEM_ID = "mem-target";

    it("throws ConflictError when attempting to transfer ownership to self", async () => {
      await expect(
        repository.transferOwnership(
          WORKSPACE_ID,
          OWNER_MEM_ID,
          OWNER_MEM_ID,
          WorkspaceRole.ADMIN,
          mockClient,
        ),
      ).rejects.toThrow(ConflictError);
    });

    it("throws ConflictError when owner demotion affects 0 rows (concurrent ownership transfer)", async () => {
      mockClient.workspaceMembership.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        repository.transferOwnership(
          WORKSPACE_ID,
          OWNER_MEM_ID,
          TARGET_MEM_ID,
          WorkspaceRole.ADMIN,
          mockClient,
        ),
      ).rejects.toThrow("Ownership transfer failed: The workspace owner state has changed concurrently.");

      expect(mockClient.workspaceMembership.updateMany).toHaveBeenCalledTimes(1);
    });

    it("throws ConflictError when target promotion affects 0 rows (target role changed concurrently)", async () => {
      // 1. Owner demotion succeeds
      mockClient.workspaceMembership.updateMany.mockResolvedValueOnce({ count: 1 });
      // 2. Target promotion fails (e.g. target is no longer ADMIN)
      mockClient.workspaceMembership.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        repository.transferOwnership(
          WORKSPACE_ID,
          OWNER_MEM_ID,
          TARGET_MEM_ID,
          WorkspaceRole.ADMIN,
          mockClient,
        ),
      ).rejects.toThrow("Ownership transfer failed: Target member role or eligibility changed concurrently.");

      expect(mockClient.workspaceMembership.updateMany).toHaveBeenCalledWith({
        where: {
          id: TARGET_MEM_ID,
          workspaceId: WORKSPACE_ID,
          role: WorkspaceRole.ADMIN,
        },
        data: {
          role: WorkspaceRole.OWNER,
        },
      });
    });

    it("successfully demotes owner and promotes target when all preconditions hold", async () => {
      mockClient.workspaceMembership.updateMany
        .mockResolvedValueOnce({ count: 1 }) // demote owner
        .mockResolvedValueOnce({ count: 1 }); // promote target

      const updatedRecord = {
        id: TARGET_MEM_ID,
        workspaceId: WORKSPACE_ID,
        userId: "user-target",
        role: WorkspaceRole.OWNER,
        createdAt: new Date(),
        updatedAt: new Date(),
        user: {
          id: "user-target",
          email: "target@test.com",
          name: "Target User",
        },
      };
      mockClient.workspaceMembership.findUnique.mockResolvedValue(updatedRecord);

      const result = await repository.transferOwnership(
        WORKSPACE_ID,
        OWNER_MEM_ID,
        TARGET_MEM_ID,
        WorkspaceRole.ADMIN,
        mockClient,
      );

      expect(mockClient.workspaceMembership.updateMany).toHaveBeenNthCalledWith(
        1,
        {
          where: {
            id: OWNER_MEM_ID,
            workspaceId: WORKSPACE_ID,
            role: WorkspaceRole.OWNER,
          },
          data: {
            role: WorkspaceRole.ADMIN,
          },
        },
      );
      expect(mockClient.workspaceMembership.updateMany).toHaveBeenNthCalledWith(
        2,
        {
          where: {
            id: TARGET_MEM_ID,
            workspaceId: WORKSPACE_ID,
            role: WorkspaceRole.ADMIN,
          },
          data: {
            role: WorkspaceRole.OWNER,
          },
        },
      );
      expect(result).toEqual(updatedRecord);
    });
  });

  describe("findMembership()", () => {
    const WORKSPACE_ID = "ws-find-1";
    const USER_ID = "user-find-1";

    it("queries using composite workspaceId_userId key, selects safe user fields, and forwards client", async () => {
      const mockRecord = {
        id: "mem-1",
        workspaceId: WORKSPACE_ID,
        userId: USER_ID,
        role: WorkspaceRole.EDITOR,
        user: { id: USER_ID, email: "find@test.com", name: "Find User" },
      };
      mockClient.workspaceMembership.findUnique.mockResolvedValueOnce(mockRecord);

      const result = await repository.findMembership(
        WORKSPACE_ID,
        USER_ID,
        mockClient,
      );

      expect(mockClient.workspaceMembership.findUnique).toHaveBeenCalledWith({
        where: {
          workspaceId_userId: {
            workspaceId: WORKSPACE_ID,
            userId: USER_ID,
          },
        },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              name: true,
            },
          },
        },
      });
      expect(result).toEqual(mockRecord);
    });
  });

  describe("findWorkspaceMembers()", () => {
    const WORKSPACE_ID = "ws-list-1";

    it("filters by workspaceId, includes safe user fields, orders by createdAt asc, and forwards client", async () => {
      const mockMembers = [
        {
          id: "mem-1",
          workspaceId: WORKSPACE_ID,
          userId: "u-1",
          role: WorkspaceRole.OWNER,
          createdAt: new Date("2026-01-01T00:00:00Z"),
          user: { id: "u-1", email: "u1@test.com", name: "U1" },
        },
        {
          id: "mem-2",
          workspaceId: WORKSPACE_ID,
          userId: "u-2",
          role: WorkspaceRole.EDITOR,
          createdAt: new Date("2026-01-02T00:00:00Z"),
          user: { id: "u-2", email: "u2@test.com", name: "U2" },
        },
      ];
      mockClient.workspaceMembership.findMany.mockResolvedValueOnce(mockMembers);

      const result = await repository.findWorkspaceMembers(
        WORKSPACE_ID,
        mockClient,
      );

      expect(mockClient.workspaceMembership.findMany).toHaveBeenCalledWith({
        where: { workspaceId: WORKSPACE_ID },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              name: true,
            },
          },
        },
        orderBy: {
          createdAt: "asc",
        },
      });
      expect(result).toEqual(mockMembers);
    });
  });

  describe("updateMembershipRole()", () => {
    const MEM_ID = "mem-update-1";

    it("calls updateMany with membership ID and expected role, then fetches and returns updated record", async () => {
      mockClient.workspaceMembership.updateMany.mockResolvedValueOnce({ count: 1 });
      const updatedRecord = {
        id: MEM_ID,
        workspaceId: "ws-1",
        userId: "user-1",
        role: WorkspaceRole.ADMIN,
        user: { id: "user-1", email: "u1@test.com", name: "U1" },
      };
      mockClient.workspaceMembership.findUnique.mockResolvedValueOnce(updatedRecord);

      const result = await repository.updateMembershipRole(
        MEM_ID,
        WorkspaceRole.ADMIN,
        WorkspaceRole.EDITOR,
        mockClient,
      );

      expect(mockClient.workspaceMembership.updateMany).toHaveBeenCalledWith({
        where: {
          id: MEM_ID,
          role: WorkspaceRole.EDITOR,
        },
        data: {
          role: WorkspaceRole.ADMIN,
        },
      });
      expect(mockClient.workspaceMembership.findUnique).toHaveBeenCalledWith({
        where: { id: MEM_ID },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              name: true,
            },
          },
        },
      });
      expect(result).toEqual(updatedRecord);
    });

    it("throws ConflictError when updateMany affects 0 rows", async () => {
      mockClient.workspaceMembership.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        repository.updateMembershipRole(
          MEM_ID,
          WorkspaceRole.ADMIN,
          WorkspaceRole.EDITOR,
          mockClient,
        ),
      ).rejects.toThrow(ConflictError);

      expect(mockClient.workspaceMembership.findUnique).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when updated record cannot be found after successful updateMany", async () => {
      mockClient.workspaceMembership.updateMany.mockResolvedValueOnce({ count: 1 });
      mockClient.workspaceMembership.findUnique.mockResolvedValueOnce(null);

      await expect(
        repository.updateMembershipRole(
          MEM_ID,
          WorkspaceRole.ADMIN,
          WorkspaceRole.EDITOR,
          mockClient,
        ),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("deleteMembership()", () => {
    const MEM_ID = "mem-del-1";

    it("deletes membership when ID and expectedCurrentRole match, returning { success: true }", async () => {
      mockClient.workspaceMembership.deleteMany.mockResolvedValueOnce({ count: 1 });

      const result = await repository.deleteMembership(
        MEM_ID,
        WorkspaceRole.VIEWER,
        mockClient,
      );

      expect(mockClient.workspaceMembership.deleteMany).toHaveBeenCalledWith({
        where: {
          id: MEM_ID,
          role: WorkspaceRole.VIEWER,
        },
      });
      expect(result).toEqual({ success: true });
    });

    it("throws ConflictError when deleteMany affects 0 rows", async () => {
      mockClient.workspaceMembership.deleteMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        repository.deleteMembership(
          MEM_ID,
          WorkspaceRole.VIEWER,
          mockClient,
        ),
      ).rejects.toThrow(ConflictError);
    });
  });

  // RT-01: chat:join holds this lock while it joins the workspace chat room
  describe("lockMembershipForKeyShare()", () => {
    const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
    const USER_ID = "00000000-0000-4000-8000-000000000001";

    it("locks the membership row FOR KEY SHARE on the supplied transaction client", async () => {
      const tx = { $queryRaw: vi.fn().mockResolvedValue([{ id: "mem-1", role: WorkspaceRole.EDITOR }]) };

      await repository.lockMembershipForKeyShare(WORKSPACE_ID, USER_ID, tx as any);

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      const [strings, ...values] = tx.$queryRaw.mock.calls[0]!;
      const sql = (strings as readonly string[]).join("?");
      expect(sql).toContain('SELECT id, role FROM "workspace_memberships"');
      expect(sql).toContain('"workspaceId" = ?');
      expect(sql).toContain('"userId" = ?');
      expect(sql).toContain("FOR KEY SHARE");
      expect(sql).not.toContain("FOR UPDATE");
      expect(values).toEqual([WORKSPACE_ID, USER_ID]);
    });

    it("returns { id, role } when the membership exists", async () => {
      const tx = { $queryRaw: vi.fn().mockResolvedValue([{ id: "mem-1", role: WorkspaceRole.VIEWER }]) };

      await expect(
        repository.lockMembershipForKeyShare(WORKSPACE_ID, USER_ID, tx as any),
      ).resolves.toEqual({ id: "mem-1", role: WorkspaceRole.VIEWER });
    });

    it("returns null when there is no membership", async () => {
      const tx = { $queryRaw: vi.fn().mockResolvedValue([]) };

      await expect(
        repository.lockMembershipForKeyShare(WORKSPACE_ID, USER_ID, tx as any),
      ).resolves.toBeNull();
    });
  });
});
