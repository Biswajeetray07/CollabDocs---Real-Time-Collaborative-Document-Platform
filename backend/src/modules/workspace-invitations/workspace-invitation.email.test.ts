import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import { WorkspaceInvitationService } from "./workspace-invitation.service.js";
import { registerInvitationMailer, type InvitationEmailSender } from "./invitation-mailer.js";
import { Prisma, WorkspaceRole, WorkspaceInvitationStatus } from "../../generated/prisma/client.js";
import { ConflictError, ForbiddenError } from "../../errors/app.error.js";
import type { RawWorkspaceInvitationRecord } from "./workspace-invitation.dto.js";

// Invitation emails from WorkspaceInvitationService.createInvitation: sent once, after the
// commit, to the invited address whether or not it has an account; never when creation fails;
// never awaited. A fake sender is registered, so nothing reaches SMTP.

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_USER_ID = "22222222-2222-4222-8222-222222222222";
const INVITEE_USER_ID = "55555555-5555-4555-8555-555555555555";
const INVITATION_ID = "66666666-6666-4666-8666-666666666666";
const INVITEE_EMAIL = "bob@example.com";
const APP_URL = "https://app.example.com";
const EXPIRES_AT = new Date("2026-12-24T10:00:00.000Z");

const PAYLOAD = { workspaceId: WORKSPACE_ID, email: INVITEE_EMAIL, role: WorkspaceRole.VIEWER };

function makeRecord(): RawWorkspaceInvitationRecord {
  return {
    id: INVITATION_ID,
    workspaceId: WORKSPACE_ID,
    inviterId: OWNER_USER_ID,
    inviteeId: null,
    inviteeEmail: INVITEE_EMAIL,
    role: WorkspaceRole.VIEWER,
    status: WorkspaceInvitationStatus.PENDING,
    expiresAt: EXPIRES_AT,
    createdAt: new Date(),
    updatedAt: new Date(),
    workspace: { id: WORKSPACE_ID, name: "Engineering Team" },
    inviter: { id: OWNER_USER_ID, name: "Alice Owner", email: "alice@example.com" },
  };
}

let mockRepo: Record<string, ReturnType<typeof vi.fn>>;
let mockDb: { $transaction: ReturnType<typeof vi.fn> };
let service: WorkspaceInvitationService;
type SendWorkspaceInvitation = InvitationEmailSender["sendWorkspaceInvitation"];
let sender: { sendWorkspaceInvitation: Mock<SendWorkspaceInvitation> };
let unregister: () => void;

beforeEach(() => {
  mockRepo = {
    // 1st call: the actor (OWNER); later calls: the invitee is not a member
    findWorkspaceMembership: vi
      .fn()
      .mockResolvedValueOnce({ id: "mem-owner", role: WorkspaceRole.OWNER })
      .mockResolvedValue(null),
    findUserByEmail: vi.fn().mockResolvedValue(null),
    findPendingInvitation: vi.fn().mockResolvedValue(null),
    updateStatusIfPending: vi.fn().mockResolvedValue({ count: 1 }),
    createInvitation: vi.fn().mockResolvedValue(makeRecord()),
  };
  mockDb = { $transaction: vi.fn().mockImplementation(async (callback) => callback({ _isTx: true })) };

  service = new WorkspaceInvitationService(
    mockRepo as any,
    { createNotification: vi.fn().mockResolvedValue(null) } as any,
    mockDb as any,
    { emitNotificationsCreated: vi.fn() } as any,
  );

  sender = { sendWorkspaceInvitation: vi.fn<SendWorkspaceInvitation>().mockResolvedValue(undefined) };
  unregister = registerInvitationMailer(sender, APP_URL);
});

afterEach(() => {
  unregister();
});

const EXPECTED_DETAILS = {
  inviterName: "Alice Owner",
  workspaceName: "Engineering Team",
  role: WorkspaceRole.VIEWER,
  expiresAt: EXPIRES_AT,
  invitationUrl: `${APP_URL}/invitations/${INVITATION_ID}`,
};

describe("createInvitation sends the invitation email", () => {
  it("once, to an address without an account", async () => {
    const result = await service.createInvitation(OWNER_USER_ID, PAYLOAD);

    expect(result.id).toBe(INVITATION_ID);
    expect(sender.sendWorkspaceInvitation).toHaveBeenCalledTimes(1);
    expect(sender.sendWorkspaceInvitation).toHaveBeenCalledWith(INVITEE_EMAIL, EXPECTED_DETAILS);
  });

  it("once, identically, to an address with an account (no enumeration difference)", async () => {
    mockRepo.findUserByEmail.mockResolvedValue({ id: INVITEE_USER_ID, email: INVITEE_EMAIL });

    await service.createInvitation(OWNER_USER_ID, PAYLOAD);

    expect(sender.sendWorkspaceInvitation).toHaveBeenCalledTimes(1);
    expect(sender.sendWorkspaceInvitation).toHaveBeenCalledWith(INVITEE_EMAIL, EXPECTED_DETAILS);
  });

  it("does not wait for delivery: a hanging SMTP send never delays the response", async () => {
    sender.sendWorkspaceInvitation.mockReturnValue(new Promise(() => {}));

    await expect(service.createInvitation(OWNER_USER_ID, PAYLOAD)).resolves.toMatchObject({
      id: INVITATION_ID,
    });
  });

  it("does not fail the invitation when delivery fails", async () => {
    sender.sendWorkspaceInvitation.mockRejectedValue(new Error("SMTP down"));

    await expect(service.createInvitation(OWNER_USER_ID, PAYLOAD)).resolves.toMatchObject({
      id: INVITATION_ID,
    });
  });
});

describe("createInvitation sends no email when nothing was created", () => {
  it("when the actor may not invite", async () => {
    mockRepo.findWorkspaceMembership.mockReset().mockResolvedValue({
      id: "mem-viewer",
      role: WorkspaceRole.VIEWER,
    });

    await expect(service.createInvitation(OWNER_USER_ID, PAYLOAD)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(sender.sendWorkspaceInvitation).not.toHaveBeenCalled();
  });

  it("when a pending invitation already exists", async () => {
    mockRepo.findPendingInvitation.mockResolvedValue({
      id: "older",
      expiresAt: new Date(Date.now() + 60_000),
    });

    await expect(service.createInvitation(OWNER_USER_ID, PAYLOAD)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(sender.sendWorkspaceInvitation).not.toHaveBeenCalled();
  });

  it("when the database rejects a concurrent duplicate (P2002)", async () => {
    mockRepo.createInvitation.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "test",
      }),
    );

    await expect(service.createInvitation(OWNER_USER_ID, PAYLOAD)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(sender.sendWorkspaceInvitation).not.toHaveBeenCalled();
  });
});
