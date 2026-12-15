import { describe, it, expect, vi } from "vitest";
import { getMembershipOrThrow } from "./membership.guard.js";
import type { MembershipRepository } from "./membership.repository.js";
import { NotFoundError } from "../../errors/app.error.js";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";

function makeRepo(result: unknown) {
  const findMembership = vi.fn().mockResolvedValue(result);
  const repo = { findMembership } as unknown as Pick<MembershipRepository, "findMembership">;
  return { repo, findMembership };
}

describe("getMembershipOrThrow (MAINT-02)", () => {
  it("returns the membership when the user is a member", async () => {
    const membership = { id: "m-1", workspaceId: WORKSPACE_ID, userId: USER_ID, role: "EDITOR" };
    const { repo } = makeRepo(membership);

    await expect(getMembershipOrThrow(repo, WORKSPACE_ID, USER_ID)).resolves.toBe(membership);
  });

  it("throws NotFoundError('Workspace not found') for a non-member", async () => {
    const { repo } = makeRepo(null);

    const error = await getMembershipOrThrow(repo, WORKSPACE_ID, USER_ID).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundError);
    expect((error as NotFoundError).message).toBe("Workspace not found");
  });

  it("calls findMembership with exactly two arguments when no client is given", async () => {
    const { repo, findMembership } = makeRepo({ id: "m-1" });

    await getMembershipOrThrow(repo, WORKSPACE_ID, USER_ID);

    expect(findMembership).toHaveBeenCalledTimes(1);
    expect(findMembership.mock.calls[0]).toEqual([WORKSPACE_ID, USER_ID]);
  });

  it("forwards the transaction client when one is given", async () => {
    const { repo, findMembership } = makeRepo({ id: "m-1" });
    const tx = { marker: "tx" } as never;

    await getMembershipOrThrow(repo, WORKSPACE_ID, USER_ID, tx);

    expect(findMembership.mock.calls[0]).toEqual([WORKSPACE_ID, USER_ID, tx]);
  });
});
