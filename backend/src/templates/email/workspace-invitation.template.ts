import { escapeHtml } from "../../lib/html.js";
import type { WorkspaceRole } from "../../generated/prisma/client.js";

export interface WorkspaceInvitationEmailDetails {
  /** The inviter's name, or their email when they have not set a name. */
  inviterName: string;
  workspaceName: string;
  /** Invitations are EDITOR or VIEWER (route validation); the others are listed for safety. */
  role: WorkspaceRole;
  expiresAt: Date;
  /** Link to this invitation in the app, or null when no APP_URL is available. */
  invitationUrl: string | null;
}

const ROLE_DESCRIPTIONS: Record<WorkspaceRole, string> = {
  OWNER: "Owner",
  ADMIN: "Admin: you can manage the workspace, its members and its documents",
  EDITOR: "Editor: you can edit documents together with the team in real time",
  VIEWER: "Viewer: you can open and read the workspace's documents",
};

/** "December 24, 2026 (UTC)": the same date for every reader, whatever their time zone. */
export function formatInvitationExpiry(expiresAt: Date): string {
  const date = expiresAt.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
  return `${date} (UTC)`;
}

/**
 * Every user-entered value (inviter and workspace names) is HTML-escaped: they are chosen by
 * the inviter and shown to someone else, so they must never become markup or links.
 */
export const workspaceInvitationEmailTemplate = (details: WorkspaceInvitationEmailDetails) => {
  const inviter = escapeHtml(details.inviterName);
  const workspace = escapeHtml(details.workspaceName);
  const role = escapeHtml(ROLE_DESCRIPTIONS[details.role]);
  const expiry = escapeHtml(formatInvitationExpiry(details.expiresAt));

  const action = details.invitationUrl
    ? `
      <div class="action">
        <a class="button" href="${escapeHtml(details.invitationUrl)}">View invitation</a>
      </div>
      <p class="hint">Sign in, or create an account with this email address, to accept.</p>`
    : `
      <p>Open CollabDocs and sign in, or create an account with this email address, to see and accept the invitation.</p>`;

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>You've been invited to a workspace - CollabDocs</title>
  <style>
    body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #f4f7f6; margin: 0; padding: 0; }
    .container { max-width: 600px; margin: 40px auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; box-shadow: 0 4px 10px rgba(0,0,0,0.1); }
    .header { background-color: #4338ca; color: #ffffff; padding: 30px 20px; text-align: center; }
    .header h1 { margin: 0; font-size: 24px; font-weight: 600; }
    .content { padding: 40px 30px; color: #333333; line-height: 1.6; }
    .content h2 { color: #1f2937; margin-top: 0; font-size: 20px; }
    .details { background-color: #f3f4f6; border-radius: 6px; padding: 16px 20px; margin: 24px 0; }
    .details p { margin: 4px 0; }
    .action { text-align: center; margin: 30px 0 12px; }
    .button { display: inline-block; background-color: #4338ca; color: #ffffff !important; text-decoration: none; padding: 12px 28px; border-radius: 6px; font-weight: 600; }
    .hint { font-size: 14px; color: #6b7280; text-align: center; margin-top: 0; }
    .footer { background-color: #f9fafb; padding: 20px; text-align: center; font-size: 13px; color: #9ca3af; border-top: 1px solid #e5e7eb; }
    .footer p { margin: 5px 0; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>CollabDocs</h1>
    </div>
    <div class="content">
      <h2>You've been invited to a workspace</h2>
      <p><strong>${inviter}</strong> invited you to join the workspace <strong>${workspace}</strong> on CollabDocs.</p>

      <div class="details">
        <p><strong>Role:</strong> ${role}</p>
        <p><strong>Invitation expires:</strong> ${expiry}</p>
      </div>
      ${action}
    </div>
    <div class="footer">
      <p>&copy; ${new Date().getFullYear()} CollabDocs. All rights reserved.</p>
      <p>If you weren't expecting this invitation, you can safely ignore this email.</p>
    </div>
  </div>
</body>
</html>
`;
};
