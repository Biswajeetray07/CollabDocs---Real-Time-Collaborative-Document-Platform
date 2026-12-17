import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn() }));

vi.mock("../../config/mail/config.js", () => ({ transporter: { sendMail } }));

import { EmailService } from "./email.service.js";
import { logger } from "../../lib/logger.js";

const RECIPIENT = "person@example.com";
const OTP = "987654";

describe("EmailService (REL-01)", () => {
  const service = new EmailService();
  let infoLog: ReturnType<typeof vi.spyOn>;
  let errorLog: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    sendMail.mockReset();
    infoLog = vi.spyOn(logger, "info").mockImplementation(() => undefined as never);
    errorLog = vi.spyOn(logger, "error").mockImplementation(() => undefined as never);
  });

  afterEach(() => {
    infoLog.mockRestore();
    errorLog.mockRestore();
  });

  it.each([
    ["sendVerificationOTP", "VERIFICATION_OTP"],
    ["sendPasswordResetOTP", "PASSWORD_RESET_OTP"],
  ] as const)("%s sends the code to the recipient and logs success without the address or code", async (method, operation) => {
    sendMail.mockResolvedValue({ messageId: "id" });

    await service[method](RECIPIENT, "Person", OTP);

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ to: RECIPIENT, html: expect.stringContaining(OTP) }),
    );
    expect(infoLog).toHaveBeenCalledWith({ operation }, expect.any(String));
    const logged = JSON.stringify(infoLog.mock.calls);
    expect(logged).not.toContain(RECIPIENT);
    expect(logged).not.toContain(OTP);
  });

  it.each(["sendVerificationOTP", "sendPasswordResetOTP"] as const)(
    "%s propagates the original delivery error (with its SMTP code) and logs nothing itself",
    async (method) => {
      const smtpError = Object.assign(new Error("Invalid login: 535"), { code: "EAUTH", responseCode: 535 });
      sendMail.mockRejectedValue(smtpError);

      await expect(service[method](RECIPIENT, "Person", OTP)).rejects.toBe(smtpError);
      expect(errorLog).not.toHaveBeenCalled();
      expect(infoLog).not.toHaveBeenCalled();
    },
  );

  describe("sendWorkspaceInvitation", () => {
    const DETAILS = {
      inviterName: "Alice Owner",
      workspaceName: "Secret Project",
      role: "EDITOR" as const,
      expiresAt: new Date("2026-12-24T10:00:00.000Z"),
      invitationUrl: "https://app.example.com/invitations/inv-1",
    };

    it("sends the invitation with a fixed subject and logs success without the address or names", async () => {
      sendMail.mockResolvedValue({ messageId: "id" });

      await service.sendWorkspaceInvitation(RECIPIENT, DETAILS);

      expect(sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: RECIPIENT,
          subject: "You've been invited to a workspace on CollabDocs",
          html: expect.stringContaining("Secret Project"),
        }),
      );
      expect(infoLog).toHaveBeenCalledWith({ operation: "WORKSPACE_INVITATION" }, expect.any(String));
      const logged = JSON.stringify(infoLog.mock.calls);
      expect(logged).not.toContain(RECIPIENT);
      expect(logged).not.toContain("Secret Project");
    });

    it("propagates the original delivery error and logs nothing itself", async () => {
      const smtpError = Object.assign(new Error("Mailbox unavailable"), { code: "EENVELOPE", responseCode: 550 });
      sendMail.mockRejectedValue(smtpError);

      await expect(service.sendWorkspaceInvitation(RECIPIENT, DETAILS)).rejects.toBe(smtpError);
      expect(errorLog).not.toHaveBeenCalled();
      expect(infoLog).not.toHaveBeenCalled();
    });
  });
});
