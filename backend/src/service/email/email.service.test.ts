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
});
