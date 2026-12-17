import { transporter } from "../../config/mail/config.js";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { verificationEmailTemplate } from "../../templates/email/verification.template.js";
import { passwordResetEmailTemplate } from "../../templates/email/password-reset.template.js";
import {
  workspaceInvitationEmailTemplate,
  type WorkspaceInvitationEmailDetails,
} from "../../templates/email/workspace-invitation.template.js";

/**
 * Sends transactional emails. Delivery errors propagate unchanged (with their SMTP
 * code) to the caller, which decides how to handle them; nothing here logs the
 * recipient, the OTP, or the message body.
 */
export class EmailService {
  /**
   * Sends an OTP for email verification.
   */
  async sendVerificationOTP(
    email: string,
    name: string,
    otp: string,
  ): Promise<void> {
    await transporter.sendMail({
      from: `"CollabDocs" <${env.MAIL_FROM}>`,
      to: email,
      subject: "Verify your email - CollabDocs",
      html: verificationEmailTemplate(name, otp),
    });

    logger.info({ operation: "VERIFICATION_OTP" }, "[EmailService] Verification email sent");
  }

  /**
   * Sends an OTP for password reset.
   */
  async sendPasswordResetOTP(
    email: string,
    name: string,
    otp: string,
  ): Promise<void> {
    await transporter.sendMail({
      from: `"CollabDocs Security" <${env.MAIL_FROM}>`,
      to: email,
      subject: "Password Reset Request - CollabDocs",
      html: passwordResetEmailTemplate(name, otp),
    });

    logger.info({ operation: "PASSWORD_RESET_OTP" }, "[EmailService] Password reset email sent");
  }

  /**
   * Tells the invited address about a new workspace invitation. The subject is fixed text:
   * workspace and inviter names are chosen by the inviter, so they appear only in the
   * (escaped) body, never in the subject line a mail client shows first.
   */
  async sendWorkspaceInvitation(
    email: string,
    details: WorkspaceInvitationEmailDetails,
  ): Promise<void> {
    await transporter.sendMail({
      from: `"CollabDocs" <${env.MAIL_FROM}>`,
      to: email,
      subject: "You've been invited to a workspace on CollabDocs",
      html: workspaceInvitationEmailTemplate(details),
    });

    logger.info({ operation: "WORKSPACE_INVITATION" }, "[EmailService] Workspace invitation email sent");
  }
}

export const emailService = new EmailService();
