import { describe, it, expect, vi, beforeEach } from "vitest";
import { WorkspaceService } from "./workspace.service.js";
import { workspaceRepository } from "./workspace.repository.js";
import { commentRepository } from "../comments/comment.repository.js";
import { membershipSocketEmitter } from "../memberships/membership.socket-emitter.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { WorkspaceRole, Prisma } from "../../generated/prisma/client.js";
import type { Workspace, WorkspaceMembership } from "../../generated/prisma/client.js";
import { ForbiddenError, NotFoundError } from "../../errors/app.error.js";

// Real WorkspaceService; only its persistence layer is mocked.
vi.mock("./workspace.repository.js", () => ({
  workspaceRepository: {
    createWorkspaceWithOwner: vi.fn(),
    findWorkspacesByUserId: vi.fn(),
    findByIdWithUserMembership: vi.fn(),
    findMembership: vi.fn(),
    updateWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    lockWorkspaceForNoKeyUpdate: vi.fn(),
    lockMembershipsForUpdate: vi.fn(),
    lockDocumentsForUpdate: vi.fn(),
  },
}));

vi.mock("../comments/comment.repository.js", () => ({
  commentRepository: {
    deleteByWorkspaceDocuments: vi.fn(),
  },
}));

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    $transaction: vi.fn(),
  },
}));

vi.mock("../memberships/membership.socket-emitter.js", () => ({
  membershipSocketEmitter: {
    emitMembershipRevoked: vi.fn(),
  },
}));

const mockRepo = vi.mocked(workspaceRepository);
const mockCommentRepo = vi.mocked(commentRepository);
const mockPrisma = vi.mocked(prisma);
const mockMembershipEmitter = vi.mocked(membershipSocketEmitter);
const fakeTx = { _isTx: true } as unknown as Prisma.TransactionClient;

// ─── Fixtures ────────────────────────────────────────────────────────────────

const ACTOR_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000002";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const CREATED_AT = new Date("2026-10-01T09:00:00.000Z");
const UPDATED_AT = new Date("2026-10-02T09:00:00.000Z");

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: WORKSPACE_ID,
    name: "Engineering",
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
    ...overrides,
  };
}

function makeMembership(
  role: WorkspaceRole,
  overrides: Partial<WorkspaceMembership> = {},
): WorkspaceMembership {
  return {
    id: `mem-${role}`,
    workspaceId: WORKSPACE_ID,
    userId: ACTOR_ID,
    role,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  };
}

/** Public WorkspaceDTO shape for a workspace seen with the given role. */
function expectedDTO(workspace: Workspace, role: WorkspaceRole) {
  return {
    id: workspace.id,
    name: workspace.name,
    role,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  };
}

let service: WorkspaceService;

beforeEach(() => {
  vi.resetAllMocks();
  service = new WorkspaceService();
  // deleteWorkspace runs its callback with one stable fake transaction client.
  mockPrisma.$transaction.mockImplementation(
    (async (callback: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      callback(fakeTx)) as unknown as typeof prisma.$transaction,
  );
  mockCommentRepo.deleteByWorkspaceDocuments.mockResolvedValue(0);
  // DATA-08 deletion locks: the workspace exists; the document lock count is not used by the
  // service. The locked memberships ({ id, userId }) are notified after commit (RT-02).
  mockRepo.lockWorkspaceForNoKeyUpdate.mockResolvedValue(true);
  mockRepo.lockMembershipsForUpdate.mockResolvedValue([]);
  mockRepo.lockDocumentsForUpdate.mockResolvedValue(0);
  mockMembershipEmitter.emitMembershipRevoked.mockResolvedValue(undefined);
});

// ─── createWorkspace ─────────────────────────────────────────────────────────

describe("WorkspaceService.createWorkspace", () => {
  it("creates the workspace for the authenticated user and returns it with the OWNER role", async () => {
    const workspace = makeWorkspace({ name: "New Team" });
    mockRepo.createWorkspaceWithOwner.mockResolvedValue({
      workspace,
      membership: makeMembership(WorkspaceRole.OWNER),
    });

    const result = await service.createWorkspace(ACTOR_ID, { name: "New Team" });

    expect(mockRepo.createWorkspaceWithOwner).toHaveBeenCalledTimes(1);
    expect(mockRepo.createWorkspaceWithOwner).toHaveBeenCalledWith({
      name: "New Team",
      userId: ACTOR_ID,
    });
    expect(result).toEqual(expectedDTO(workspace, WorkspaceRole.OWNER));
  });

  it("propagates repository errors", async () => {
    const dbError = new Error("transaction failed");
    mockRepo.createWorkspaceWithOwner.mockRejectedValue(dbError);

    await expect(service.createWorkspace(ACTOR_ID, { name: "New Team" })).rejects.toBe(dbError);
  });
});

// ─── getUserWorkspaces ───────────────────────────────────────────────────────

describe("WorkspaceService.getUserWorkspaces", () => {
  it("lists the caller's workspaces, each with the caller's own membership role", async () => {
    const engineering = makeWorkspace();
    const design = makeWorkspace({ id: OTHER_WORKSPACE_ID, name: "Design" });
    mockRepo.findWorkspacesByUserId.mockResolvedValue([
      { ...makeMembership(WorkspaceRole.OWNER), workspace: engineering },
      {
        ...makeMembership(WorkspaceRole.VIEWER, { workspaceId: OTHER_WORKSPACE_ID }),
        workspace: design,
      },
    ]);

    const result = await service.getUserWorkspaces(ACTOR_ID);

    expect(mockRepo.findWorkspacesByUserId).toHaveBeenCalledWith(ACTOR_ID);
    expect(result).toEqual([
      expectedDTO(engineering, WorkspaceRole.OWNER),
      expectedDTO(design, WorkspaceRole.VIEWER),
    ]);
  });

  it("returns an empty array when the user belongs to no workspace", async () => {
    mockRepo.findWorkspacesByUserId.mockResolvedValue([]);

    await expect(service.getUserWorkspaces(ACTOR_ID)).resolves.toEqual([]);
  });

  it("scopes the listing to the requesting user only", async () => {
    const actorWorkspace = makeWorkspace();
    const otherWorkspace = makeWorkspace({ id: OTHER_WORKSPACE_ID, name: "Not Yours" });
    mockRepo.findWorkspacesByUserId.mockImplementation(async (userId: string) =>
      userId === ACTOR_ID
        ? [{ ...makeMembership(WorkspaceRole.EDITOR), workspace: actorWorkspace }]
        : [
            {
              ...makeMembership(WorkspaceRole.OWNER, { userId: OTHER_USER_ID, workspaceId: OTHER_WORKSPACE_ID }),
              workspace: otherWorkspace,
            },
          ],
    );

    const result = await service.getUserWorkspaces(ACTOR_ID);

    expect(mockRepo.findWorkspacesByUserId).toHaveBeenCalledTimes(1);
    expect(mockRepo.findWorkspacesByUserId).toHaveBeenCalledWith(ACTOR_ID);
    expect(result.map((w) => w.id)).toEqual([WORKSPACE_ID]);
    expect(JSON.stringify(result)).not.toContain(OTHER_WORKSPACE_ID);
  });
});

// ─── getWorkspaceById ────────────────────────────────────────────────────────

describe("WorkspaceService.getWorkspaceById", () => {
  it("returns the workspace detail with the caller's role and the member count", async () => {
    const workspace = makeWorkspace();
    mockRepo.findByIdWithUserMembership.mockResolvedValue({
      ...workspace,
      memberships: [makeMembership(WorkspaceRole.ADMIN)],
      _count: { memberships: 4 },
    });

    const result = await service.getWorkspaceById(WORKSPACE_ID, ACTOR_ID);

    expect(mockRepo.findByIdWithUserMembership).toHaveBeenCalledWith(WORKSPACE_ID, ACTOR_ID);
    expect(result).toEqual({
      ...expectedDTO(workspace, WorkspaceRole.ADMIN),
      membersCount: 4,
    });
  });

  it("throws NotFoundError when the workspace does not exist", async () => {
    mockRepo.findByIdWithUserMembership.mockResolvedValue(null);

    const result = service.getWorkspaceById(WORKSPACE_ID, ACTOR_ID);
    await expect(result).rejects.toBeInstanceOf(NotFoundError);
    await expect(result).rejects.toThrow("Workspace not found");
  });

  it("throws the same NotFoundError when the caller is not a member (anti-enumeration)", async () => {
    mockRepo.findByIdWithUserMembership.mockResolvedValue({
      ...makeWorkspace(),
      memberships: [],
      _count: { memberships: 2 },
    });

    const result = service.getWorkspaceById(WORKSPACE_ID, ACTOR_ID);
    await expect(result).rejects.toBeInstanceOf(NotFoundError);
    await expect(result).rejects.toThrow("Workspace not found");
  });
});

// ─── updateWorkspace ─────────────────────────────────────────────────────────

describe("WorkspaceService.updateWorkspace", () => {
  it.each([WorkspaceRole.OWNER, WorkspaceRole.ADMIN])(
    "%s can rename the workspace and receives the DTO with their own role",
    async (role) => {
      const renamed = makeWorkspace({ name: "Renamed" });
      mockRepo.findMembership.mockResolvedValue(makeMembership(role));
      mockRepo.updateWorkspace.mockResolvedValue(renamed);

      const result = await service.updateWorkspace(WORKSPACE_ID, ACTOR_ID, { name: "Renamed" });

      expect(mockRepo.findMembership).toHaveBeenCalledWith(WORKSPACE_ID, ACTOR_ID);
      expect(mockRepo.updateWorkspace).toHaveBeenCalledTimes(1);
      expect(mockRepo.updateWorkspace).toHaveBeenCalledWith(WORKSPACE_ID, { name: "Renamed" });
      expect(result).toEqual(expectedDTO(renamed, role));
    },
  );

  it.each([WorkspaceRole.EDITOR, WorkspaceRole.VIEWER])(
    "%s is rejected with ForbiddenError and nothing is updated",
    async (role) => {
      mockRepo.findMembership.mockResolvedValue(makeMembership(role));

      const result = service.updateWorkspace(WORKSPACE_ID, ACTOR_ID, { name: "Renamed" });
      await expect(result).rejects.toBeInstanceOf(ForbiddenError);
      await expect(result).rejects.toThrow("You do not have permission to update this workspace");
      expect(mockRepo.updateWorkspace).not.toHaveBeenCalled();
    },
  );

  it("throws NotFoundError for a non-member and updates nothing", async () => {
    mockRepo.findMembership.mockResolvedValue(null);

    const result = service.updateWorkspace(WORKSPACE_ID, ACTOR_ID, { name: "Renamed" });
    await expect(result).rejects.toBeInstanceOf(NotFoundError);
    await expect(result).rejects.toThrow("Workspace not found");
    expect(mockRepo.updateWorkspace).not.toHaveBeenCalled();
  });

  it("maps P2025 (workspace deleted after the membership check) to 404 Workspace not found (REL-03)", async () => {
    mockRepo.findMembership.mockResolvedValue(makeMembership(WorkspaceRole.OWNER));
    mockRepo.updateWorkspace.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("No record was found for an update.", {
        code: "P2025",
        clientVersion: "7.10.0",
      }),
    );

    const result = service.updateWorkspace(WORKSPACE_ID, ACTOR_ID, { name: "Renamed" });
    await expect(result).rejects.toBeInstanceOf(NotFoundError);
    await expect(result).rejects.toThrow("Workspace not found");
  });

  it.each([
    ["another Prisma error", () =>
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "7.10.0",
      })],
    ["a plain error", () => new Error("connection lost")],
  ])("rethrows %s from the update unchanged (REL-03)", async (_label, makeError) => {
    const error = makeError();
    mockRepo.findMembership.mockResolvedValue(makeMembership(WorkspaceRole.ADMIN));
    mockRepo.updateWorkspace.mockRejectedValue(error);

    await expect(
      service.updateWorkspace(WORKSPACE_ID, ACTOR_ID, { name: "Renamed" }),
    ).rejects.toBe(error);
  });
});

// ─── deleteWorkspace ─────────────────────────────────────────────────────────

describe("WorkspaceService.deleteWorkspace", () => {
  it("OWNER can delete the workspace; comments are deleted first, in the same transaction", async () => {
    mockRepo.findMembership.mockResolvedValue(makeMembership(WorkspaceRole.OWNER));
    mockRepo.deleteWorkspace.mockResolvedValue(makeWorkspace());

    const result = await service.deleteWorkspace(WORKSPACE_ID, ACTOR_ID);

    expect(mockRepo.findMembership).toHaveBeenCalledWith(WORKSPACE_ID, ACTOR_ID);
    expect(mockPrisma.$transaction).toHaveBeenCalledOnce();
    expect(mockPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 10000,
      timeout: 10000,
    });
    expect(mockCommentRepo.deleteByWorkspaceDocuments).toHaveBeenCalledWith(WORKSPACE_ID, fakeTx);
    expect(mockRepo.deleteWorkspace).toHaveBeenCalledTimes(1);
    expect(mockRepo.deleteWorkspace).toHaveBeenCalledWith(WORKSPACE_ID, fakeTx);
    expect(mockCommentRepo.deleteByWorkspaceDocuments.mock.invocationCallOrder[0]!).toBeLessThan(
      mockRepo.deleteWorkspace.mock.invocationCallOrder[0]!,
    );
    expect(result).toEqual({ message: "Workspace deleted successfully" });
  });

  it("takes the DATA-08 locks in order (workspace → memberships → documents), all in the transaction, before the comment cleanup", async () => {
    mockRepo.findMembership.mockResolvedValue(makeMembership(WorkspaceRole.OWNER));
    mockRepo.deleteWorkspace.mockResolvedValue(makeWorkspace());

    await service.deleteWorkspace(WORKSPACE_ID, ACTOR_ID);

    expect(mockRepo.lockWorkspaceForNoKeyUpdate).toHaveBeenCalledWith(WORKSPACE_ID, fakeTx);
    expect(mockRepo.lockMembershipsForUpdate).toHaveBeenCalledWith(WORKSPACE_ID, fakeTx);
    expect(mockRepo.lockDocumentsForUpdate).toHaveBeenCalledWith(WORKSPACE_ID, fakeTx);

    const order = [
      mockRepo.lockWorkspaceForNoKeyUpdate.mock.invocationCallOrder[0]!,
      mockRepo.lockMembershipsForUpdate.mock.invocationCallOrder[0]!,
      mockRepo.lockDocumentsForUpdate.mock.invocationCallOrder[0]!,
      mockCommentRepo.deleteByWorkspaceDocuments.mock.invocationCallOrder[0]!,
      mockRepo.deleteWorkspace.mock.invocationCallOrder[0]!,
    ];
    expect(order.every((value) => typeof value === "number")).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("returns 404 and deletes nothing when the workspace disappears before its lock is taken", async () => {
    mockRepo.findMembership.mockResolvedValue(makeMembership(WorkspaceRole.OWNER));
    mockRepo.lockWorkspaceForNoKeyUpdate.mockResolvedValue(false);

    const result = service.deleteWorkspace(WORKSPACE_ID, ACTOR_ID);
    await expect(result).rejects.toBeInstanceOf(NotFoundError);
    await expect(result).rejects.toThrow("Workspace not found");
    expect(mockRepo.lockMembershipsForUpdate).not.toHaveBeenCalled();
    expect(mockRepo.lockDocumentsForUpdate).not.toHaveBeenCalled();
    expect(mockCommentRepo.deleteByWorkspaceDocuments).not.toHaveBeenCalled();
    expect(mockRepo.deleteWorkspace).not.toHaveBeenCalled();
  });

  it("propagates a workspace deletion failure out of the transaction (so the comment cleanup rolls back)", async () => {
    mockRepo.findMembership.mockResolvedValue(makeMembership(WorkspaceRole.OWNER));
    const failure = new Error("delete failed");
    mockRepo.deleteWorkspace.mockRejectedValue(failure);

    await expect(service.deleteWorkspace(WORKSPACE_ID, ACTOR_ID)).rejects.toBe(failure);
    expect(mockCommentRepo.deleteByWorkspaceDocuments).toHaveBeenCalledWith(WORKSPACE_ID, fakeTx);
  });

  it.each([WorkspaceRole.ADMIN, WorkspaceRole.EDITOR, WorkspaceRole.VIEWER])(
    "%s is rejected with ForbiddenError and nothing is deleted",
    async (role) => {
      mockRepo.findMembership.mockResolvedValue(makeMembership(role));

      const result = service.deleteWorkspace(WORKSPACE_ID, ACTOR_ID);
      await expect(result).rejects.toBeInstanceOf(ForbiddenError);
      await expect(result).rejects.toThrow("Only the workspace owner can delete this workspace");
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
      expect(mockCommentRepo.deleteByWorkspaceDocuments).not.toHaveBeenCalled();
      expect(mockRepo.deleteWorkspace).not.toHaveBeenCalled();
    },
  );

  it("throws NotFoundError for a non-member and deletes nothing", async () => {
    mockRepo.findMembership.mockResolvedValue(null);

    const result = service.deleteWorkspace(WORKSPACE_ID, ACTOR_ID);
    await expect(result).rejects.toBeInstanceOf(NotFoundError);
    await expect(result).rejects.toThrow("Workspace not found");
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockCommentRepo.deleteByWorkspaceDocuments).not.toHaveBeenCalled();
    expect(mockRepo.deleteWorkspace).not.toHaveBeenCalled();
  });
});

// ─── deleteWorkspace: RT-02 post-commit revocation events ────────────────────

describe("WorkspaceService.deleteWorkspace — RT-02 workspace:membership:revoked (WORKSPACE_DELETED)", () => {
  const MEMBER_B = "00000000-0000-4000-8000-00000000000b";
  const MEMBER_C = "00000000-0000-4000-8000-00000000000c";
  const lockedMemberships = [
    { id: "mem-a", userId: ACTOR_ID },
    { id: "mem-b", userId: MEMBER_B },
    { id: "mem-c", userId: MEMBER_C },
  ];

  function arrangeOwnerDeletion() {
    mockRepo.findMembership.mockResolvedValue(makeMembership(WorkspaceRole.OWNER));
    mockRepo.lockMembershipsForUpdate.mockResolvedValue(lockedMemberships);
    mockRepo.deleteWorkspace.mockResolvedValue(makeWorkspace());
  }

  it("emits one revocation per locked member, the actor included, in lock (ID) order", async () => {
    arrangeOwnerDeletion();

    const result = await service.deleteWorkspace(WORKSPACE_ID, ACTOR_ID);

    expect(result).toEqual({ message: "Workspace deleted successfully" });
    expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledTimes(3);
    expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenNthCalledWith(
      1, ACTOR_ID, WORKSPACE_ID, "WORKSPACE_DELETED",
    );
    expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenNthCalledWith(
      2, MEMBER_B, WORKSPACE_ID, "WORKSPACE_DELETED",
    );
    expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenNthCalledWith(
      3, MEMBER_C, WORKSPACE_ID, "WORKSPACE_DELETED",
    );
  });

  it("emits only after the deletion transaction has committed", async () => {
    arrangeOwnerDeletion();
    const steps: string[] = [];
    mockPrisma.$transaction.mockImplementation(
      (async (callback: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        steps.push("transaction:start");
        const txResult = await callback(fakeTx);
        steps.push("transaction:commit");
        return txResult;
      }) as unknown as typeof prisma.$transaction,
    );
    mockRepo.deleteWorkspace.mockImplementation((async () => {
      steps.push("transaction:deleteWorkspace");
      return makeWorkspace();
    }) as any);
    mockMembershipEmitter.emitMembershipRevoked.mockImplementation(async (userId) => {
      steps.push(`emit:${userId}`);
    });

    await service.deleteWorkspace(WORKSPACE_ID, ACTOR_ID);

    expect(steps).toEqual([
      "transaction:start",
      "transaction:deleteWorkspace",
      "transaction:commit",
      `emit:${ACTOR_ID}`,
      `emit:${MEMBER_B}`,
      `emit:${MEMBER_C}`,
    ]);
  });

  it("emits nothing when the deletion transaction rolls back", async () => {
    arrangeOwnerDeletion();
    mockRepo.deleteWorkspace.mockRejectedValue(new Error("delete failed"));

    await expect(service.deleteWorkspace(WORKSPACE_ID, ACTOR_ID)).rejects.toThrow("delete failed");

    expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
  });

  it("emits nothing when the transaction fails after its callback completed (failed commit)", async () => {
    arrangeOwnerDeletion();
    mockPrisma.$transaction.mockImplementation(
      (async (callback: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        await callback(fakeTx);
        throw new Error("commit failed");
      }) as unknown as typeof prisma.$transaction,
    );

    await expect(service.deleteWorkspace(WORKSPACE_ID, ACTOR_ID)).rejects.toThrow("commit failed");

    expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
  });

  it("emits nothing when the workspace disappeared before its lock (404)", async () => {
    mockRepo.findMembership.mockResolvedValue(makeMembership(WorkspaceRole.OWNER));
    mockRepo.lockWorkspaceForNoKeyUpdate.mockResolvedValue(false);

    await expect(service.deleteWorkspace(WORKSPACE_ID, ACTOR_ID)).rejects.toBeInstanceOf(NotFoundError);

    expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
  });

  it("one failed emission is logged and does not prevent attempts for the other members or fail the deletion", async () => {
    arrangeOwnerDeletion();
    const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    mockMembershipEmitter.emitMembershipRevoked
      .mockRejectedValueOnce(new Error("emit failed"))
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);

    const result = await service.deleteWorkspace(WORKSPACE_ID, ACTOR_ID);

    expect(result).toEqual({ message: "Workspace deleted successfully" });
    expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenCalledTimes(3);
    expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenNthCalledWith(
      2, MEMBER_B, WORKSPACE_ID, "WORKSPACE_DELETED",
    );
    expect(mockMembershipEmitter.emitMembershipRevoked).toHaveBeenNthCalledWith(
      3, MEMBER_C, WORKSPACE_ID, "WORKSPACE_DELETED",
    );
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        memberUserId: ACTOR_ID,
        workspaceId: WORKSPACE_ID,
        actorUserId: ACTOR_ID,
      }),
      "Failed to emit workspace membership revoked event after workspace deletion",
    );
    loggerErrorSpy.mockRestore();
  });

  it("emits nothing when no memberships were locked", async () => {
    arrangeOwnerDeletion();
    mockRepo.lockMembershipsForUpdate.mockResolvedValue([]);

    await service.deleteWorkspace(WORKSPACE_ID, ACTOR_ID);

    expect(mockMembershipEmitter.emitMembershipRevoked).not.toHaveBeenCalled();
  });
});
