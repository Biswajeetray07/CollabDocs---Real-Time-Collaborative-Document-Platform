import type { WorkspaceRole } from "../../generated/prisma/client.js";
import type { WorkspaceInvitationEmailDetails } from "../../templates/email/workspace-invitation.template.js";
import { logger } from "../../lib/logger.js";

/** What actually delivers the email: emailService, installed by server.ts. */
export interface InvitationEmailSender {
  sendWorkspaceInvitation(email: string, details: WorkspaceInvitationEmailDetails): Promise<void>;
}

/** A just-committed invitation, as the service knows it. */
export interface NewInvitationEmail {
  invitationId: string;
  workspaceId: string;
  /** The normalized invited address (registered or not). */
  inviteeEmail: string;
  inviterName: string | null;
  inviterEmail: string;
  workspaceName: string;
  role: WorkspaceRole;
  expiresAt: Date;
}

let sender: InvitationEmailSender | null = null;
let appUrl: string | null = null;

/**
 * Turns invitation emails on (server.ts, with emailService and the resolved APP_URL).
 * Returns a function that turns them off again if this registration is still current (tests).
 */
export function registerInvitationMailer(
  next: InvitationEmailSender,
  baseUrl: string | null,
): () => void {
  sender = next;
  appUrl = baseUrl;
  return () => {
    if (sender === next) {
      sender = null;
      appUrl = null;
    }
  };
}

/** Link to the invitation in the app: the frontend shows it with Accept / Decline. */
export function invitationUrl(baseUrl: string, invitationId: string): string {
  return `${baseUrl}/invitations/${encodeURIComponent(invitationId)}`;
}

/**
 * Called by the invitation service after the invitation has committed. Until a sender is
 * registered — and in every test that does not register one — it does nothing, so no test can
 * ever send real mail through the SMTP settings in `.env`.
 *
 * The service does not await it: the response never waits for SMTP, and its timing is the
 * same whether or not the address has an account. The returned promise always resolves; a
 * failed delivery is logged with safe fields only (never the address or the email body).
 */
export const invitationMailer = {
  invitationCreated(invitation: NewInvitationEmail): Promise<void> {
    const current = sender;
    if (!current) {
      return Promise.resolve();
    }

    const details: WorkspaceInvitationEmailDetails = {
      inviterName: invitation.inviterName?.trim() || invitation.inviterEmail,
      workspaceName: invitation.workspaceName,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
      invitationUrl: appUrl ? invitationUrl(appUrl, invitation.invitationId) : null,
    };

    const logFailure = (err: unknown) => {
      const e = (err ?? {}) as { name?: unknown; code?: unknown; responseCode?: unknown; command?: unknown };
      logger.error(
        {
          operation: "WORKSPACE_INVITATION",
          invitationId: invitation.invitationId,
          workspaceId: invitation.workspaceId,
          error: { name: e.name, code: e.code, responseCode: e.responseCode, command: e.command },
        },
        "Invitation email delivery failed after the invitation was created",
      );
    };

    try {
      return Promise.resolve(current.sendWorkspaceInvitation(invitation.inviteeEmail, details)).catch(
        logFailure,
      );
    } catch (err) {
      logFailure(err);
      return Promise.resolve();
    }
  },
};
