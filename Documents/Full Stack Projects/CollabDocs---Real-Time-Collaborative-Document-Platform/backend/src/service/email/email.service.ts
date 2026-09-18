import { transporter } from "../../config/mail/config.js";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { verificationEmailTemplate } from "../../templates/email/verification.template.js";
import { passwordResetEmailTemplate } from "../../templates/email/password-reset.template.js";

export class EmailService {
  /**
   * Sends an OTP for email verification.
   */
  async sendVerificationOTP(
    email: string,
    name: string,
    otp: string,
  ): Promise<void> {
    try {
      const htmlContent = verificationEmailTemplate(name, otp);

      await transporter.sendMail({
        from: `"CollabDocs" <${env.MAIL_FROM}>`,
        to: email,
        subject: "Verify your email - CollabDocs",
        html: htmlContent,
      });

      logger.info(`[EmailService] Verification OTP sent to ${email}`);
    } catch (error) {
      logger.error(
        { err: error },
        `[EmailService] Failed to send verification OTP to ${email}:`,
      );
      throw new Error("Failed to send verification email");
    }
  }

  /**
   * Sends an OTP for password reset.
   */
  async sendPasswordResetOTP(
    email: string,
    name: string,
    otp: string,
  ): Promise<void> {
    try {
      const htmlContent = passwordResetEmailTemplate(name, otp);

      await transporter.sendMail({
        from: `"CollabDocs Security" <${env.MAIL_FROM}>`,
        to: email,
        subject: "Password Reset Request - CollabDocs",
        html: htmlContent,
      });

      logger.info(`[EmailService] Password reset OTP sent to ${email}`);
    } catch (error) {
      logger.error(
        { err: error },
        `[EmailService] Failed to send password reset OTP to ${email}:`,
      );
      throw new Error("Failed to send password reset email");
    }
  }
}

export const emailService = new EmailService();
