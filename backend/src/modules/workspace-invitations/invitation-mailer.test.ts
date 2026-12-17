import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  invitationMailer,
  registerInvitationMailer,
  invitationUrl,
  type NewInvitationEmail,
} from "./invitation-mailer.js";
import { logger } from "../../lib/logger.js";

const INVITATION: NewInvitationEmail = {
  invitationId: "66666666-6666-4666-8666-666666666666",
  workspaceId: "11111111-1111-4111-8111-111111111111",
  inviteeEmail: "bob@example.com",
  inviterName: "Alice Owner",
  inviterEmail: "alice@example.com",
  workspaceName: "Engineering Team",
  role: "EDITOR",
  expiresAt: new Date("2026-12-24T10:00:00.000Z"),
};

const APP_URL = "https://app.example.com";

let unregister: (() => void) | null = null;
let errorLog: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  errorLog = vi.spyOn(logger, "error").mockImplementation(() => undefined as never);
});

afterEach(() => {
  unregister?.();
  unregister = null;
  errorLog.mockRestore();
});

function makeSender() {
  return { sendWorkspaceInvitation: vi.fn().mockResolvedValue(undefined) };
}

describe("invitationMailer", () => {
  it("does nothing until a sender is registered (tests never send real mail)", async () => {
    await expect(invitationMailer.invitationCreated(INVITATION)).resolves.toBeUndefined();
    expect(errorLog).not.toHaveBeenCalled();
  });

  it("sends to the invited address with the details and a link to this invitation", async () => {
    const sender = makeSender();
    unregister = registerInvitationMailer(sender, APP_URL);

    await invitationMailer.invitationCreated(INVITATION);

    expect(sender.sendWorkspaceInvitation).toHaveBeenCalledWith("bob@example.com", {
      inviterName: "Alice Owner",
      workspaceName: "Engineering Team",
      role: "EDITOR",
      expiresAt: INVITATION.expiresAt,
      invitationUrl: `${APP_URL}/invitations/${INVITATION.invitationId}`,
    });
  });

  it("sends no link when there is no app URL", async () => {
    const sender = makeSender();
    unregister = registerInvitationMailer(sender, null);

    await invitationMailer.invitationCreated(INVITATION);

    expect(sender.sendWorkspaceInvitation).toHaveBeenCalledWith(
      "bob@example.com",
      expect.objectContaining({ invitationUrl: null }),
    );
  });

  it.each([null, "   "])("uses the inviter's email when their name is %j", async (inviterName) => {
    const sender = makeSender();
    unregister = registerInvitationMailer(sender, APP_URL);

    await invitationMailer.invitationCreated({ ...INVITATION, inviterName });

    expect(sender.sendWorkspaceInvitation).toHaveBeenCalledWith(
      "bob@example.com",
      expect.objectContaining({ inviterName: "alice@example.com" }),
    );
  });

  it("never rejects: a failed delivery is logged with safe fields only", async () => {
    const sender = makeSender();
    sender.sendWorkspaceInvitation.mockRejectedValue(
      Object.assign(new Error("550 mailbox unavailable for bob@example.com"), {
        code: "EENVELOPE",
        responseCode: 550,
      }),
    );
    unregister = registerInvitationMailer(sender, APP_URL);

    await expect(invitationMailer.invitationCreated(INVITATION)).resolves.toBeUndefined();

    expect(errorLog).toHaveBeenCalledWith(
      {
        operation: "WORKSPACE_INVITATION",
        invitationId: INVITATION.invitationId,
        workspaceId: INVITATION.workspaceId,
        error: { name: "Error", code: "EENVELOPE", responseCode: 550, command: undefined },
      },
      expect.any(String),
    );
    const logged = JSON.stringify(errorLog.mock.calls);
    expect(logged).not.toContain("bob@example.com");
    expect(logged).not.toContain("Engineering Team");
  });

  it("never throws even if the sender throws synchronously", async () => {
    unregister = registerInvitationMailer(
      {
        sendWorkspaceInvitation: () => {
          throw new Error("boom");
        },
      },
      APP_URL,
    );

    await expect(invitationMailer.invitationCreated(INVITATION)).resolves.toBeUndefined();
    expect(errorLog).toHaveBeenCalledTimes(1);
  });

  it("unregister turns emails off again", async () => {
    const sender = makeSender();
    const off = registerInvitationMailer(sender, APP_URL);
    off();

    await invitationMailer.invitationCreated(INVITATION);

    expect(sender.sendWorkspaceInvitation).not.toHaveBeenCalled();
  });
});

describe("invitationUrl", () => {
  it("links to the invitation, with the id encoded", () => {
    expect(invitationUrl(APP_URL, "abc/../x")).toBe("https://app.example.com/invitations/abc%2F..%2Fx");
  });
});
