import { describe, it, expect, vi, beforeEach } from "vitest";
import { SocketWorkspaceChangeNotifier } from "./workspace-changes.socket-notifier.js";
import { WORKSPACE_CHANGED_EVENT } from "./workspace-changes.js";
import { getIO } from "../../lib/socket.js";
import { membershipRepository } from "../memberships/membership.repository.js";

// Same convention as the other socket emitter tests
vi.mock("../../lib/socket.js", () => ({
  getIO: vi.fn(),
  getUserRoom: (userId: string) => `user:${userId}`,
}));

vi.mock("../memberships/membership.repository.js", () => ({
  membershipRepository: { findMemberUserIds: vi.fn() },
}));

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER_A = "00000000-0000-4000-8000-00000000000a";
const MEMBER_B = "00000000-0000-4000-8000-00000000000b";

describe("SocketWorkspaceChangeNotifier", () => {
  const emit = vi.fn();
  const to = vi.fn(() => ({ emit }));
  const notifier = new SocketWorkspaceChangeNotifier();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getIO).mockReturnValue({ to } as unknown as ReturnType<typeof getIO>);
  });

  it("emits workspace:changed once, to the personal room of every current member", async () => {
    vi.mocked(membershipRepository.findMemberUserIds).mockResolvedValue([MEMBER_A, MEMBER_B]);
    const payload = { workspaceId: WORKSPACE_ID, scopes: ["tree" as const] };

    await notifier.notify(payload);

    expect(membershipRepository.findMemberUserIds).toHaveBeenCalledWith(WORKSPACE_ID);
    expect(to).toHaveBeenCalledTimes(1);
    expect(to).toHaveBeenCalledWith([`user:${MEMBER_A}`, `user:${MEMBER_B}`]);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(WORKSPACE_CHANGED_EVENT, payload);
  });

  it("emits nothing when the workspace has no members left", async () => {
    vi.mocked(membershipRepository.findMemberUserIds).mockResolvedValue([]);

    await notifier.notify({ workspaceId: WORKSPACE_ID, scopes: ["members"] });

    expect(to).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it("rejects when the member lookup fails (workspaceChanges.notify logs it)", async () => {
    vi.mocked(membershipRepository.findMemberUserIds).mockRejectedValue(new Error("db down"));

    await expect(
      notifier.notify({ workspaceId: WORKSPACE_ID, scopes: ["tree"] }),
    ).rejects.toThrow("db down");
    expect(emit).not.toHaveBeenCalled();
  });
});
