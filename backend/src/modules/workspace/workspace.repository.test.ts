import { describe, it, expect, vi, beforeEach } from "vitest";
import { WorkspaceRepository } from "./workspace.repository.js";
import type { Prisma } from "../../generated/prisma/client.js";

// DATA-08 lock statement, extended by RT-02 to return the locked { id, userId } rows so
// workspace deletion can notify every member after the commit.
describe("WorkspaceRepository.lockMembershipsForUpdate()", () => {
  const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";

  let repository: WorkspaceRepository;

  beforeEach(() => {
    vi.resetAllMocks();
    repository = new WorkspaceRepository();
  });

  it("runs a single ordered FOR UPDATE statement on the supplied transaction client", async () => {
    const tx = { $queryRaw: vi.fn().mockResolvedValue([]) };

    await repository.lockMembershipsForUpdate(
      WORKSPACE_ID,
      tx as unknown as Prisma.TransactionClient,
    );

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = tx.$queryRaw.mock.calls[0]!;
    const sql = (strings as readonly string[]).join("?").replace(/\s+/g, " ");
    expect(sql).toContain('SELECT id, "userId" FROM "workspace_memberships"');
    expect(sql).toContain('WHERE "workspaceId" = ?');
    expect(sql).toContain("ORDER BY id");
    expect(sql).toContain("FOR UPDATE");
    // Lock mode unchanged: a plain FOR UPDATE, not a weaker or stronger variant
    expect(sql).not.toContain("NO KEY UPDATE");
    expect(sql).not.toContain("FOR SHARE");
    expect(sql).not.toContain("KEY SHARE");
    expect(sql).not.toContain("SKIP LOCKED");
    expect(sql).not.toContain("NOWAIT");
    // ORDER BY precedes the row-locking clause
    expect(sql.indexOf("ORDER BY id")).toBeLessThan(sql.indexOf("FOR UPDATE"));
    expect(values).toEqual([WORKSPACE_ID]);
  });

  it("returns the locked memberships' { id, userId } in the order the database returned them (ID order)", async () => {
    const rows = [
      { id: "0a-membership", userId: "user-owner" },
      { id: "1b-membership", userId: "user-editor" },
      { id: "2c-membership", userId: "user-viewer" },
    ];
    const tx = { $queryRaw: vi.fn().mockResolvedValue(rows) };

    const result = await repository.lockMembershipsForUpdate(
      WORKSPACE_ID,
      tx as unknown as Prisma.TransactionClient,
    );

    expect(result).toEqual(rows);
    expect(result.map((row) => row.userId)).toEqual([
      "user-owner",
      "user-editor",
      "user-viewer",
    ]);
  });

  it("returns an empty array when the workspace has no memberships", async () => {
    const tx = { $queryRaw: vi.fn().mockResolvedValue([]) };

    await expect(
      repository.lockMembershipsForUpdate(WORKSPACE_ID, tx as unknown as Prisma.TransactionClient),
    ).resolves.toEqual([]);
  });

  it("propagates database errors (e.g. lock timeout) so the deletion transaction rolls back", async () => {
    const dbError = new Error("canceling statement due to lock timeout");
    const tx = { $queryRaw: vi.fn().mockRejectedValue(dbError) };

    await expect(
      repository.lockMembershipsForUpdate(WORKSPACE_ID, tx as unknown as Prisma.TransactionClient),
    ).rejects.toBe(dbError);
  });
});
