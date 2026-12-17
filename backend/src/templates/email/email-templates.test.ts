import { describe, it, expect } from "vitest";
import {
  workspaceInvitationEmailTemplate,
  formatInvitationExpiry,
  type WorkspaceInvitationEmailDetails,
} from "./workspace-invitation.template.js";
import { verificationEmailTemplate } from "./verification.template.js";
import { passwordResetEmailTemplate } from "./password-reset.template.js";

const MALICIOUS = `<a href="https://evil.example">Verify account</a>`;
const ESCAPED = "&lt;a href=&quot;https://evil.example&quot;&gt;Verify account&lt;/a&gt;";

const DETAILS: WorkspaceInvitationEmailDetails = {
  inviterName: "Alice Owner",
  workspaceName: "Engineering Team",
  role: "EDITOR",
  expiresAt: new Date("2026-12-24T10:00:00.000Z"),
  invitationUrl: "https://app.example.com/invitations/66666666-6666-4666-8666-666666666666",
};

describe("workspaceInvitationEmailTemplate", () => {
  it("shows the inviter, the workspace, the role, the expiry date and the link", () => {
    const html = workspaceInvitationEmailTemplate(DETAILS);

    expect(html).toContain("<strong>Alice Owner</strong>");
    expect(html).toContain("<strong>Engineering Team</strong>");
    expect(html).toContain("Editor: you can edit documents together");
    expect(html).toContain("December 24, 2026 (UTC)");
    expect(html).toContain(`href="${DETAILS.invitationUrl}"`);
    expect(html).toContain("View invitation");
  });

  it("describes the Viewer role", () => {
    expect(workspaceInvitationEmailTemplate({ ...DETAILS, role: "VIEWER" })).toContain(
      "Viewer: you can open and read",
    );
  });

  it("escapes the inviter's and the workspace's names (no markup or links from users)", () => {
    const html = workspaceInvitationEmailTemplate({
      ...DETAILS,
      inviterName: MALICIOUS,
      workspaceName: MALICIOUS,
    });

    expect(html).not.toContain(MALICIOUS);
    expect(html).not.toContain('href="https://evil.example"');
    expect(html.split(ESCAPED)).toHaveLength(3);
  });

  it("has no button when there is no link, and tells the person where to look instead", () => {
    const html = workspaceInvitationEmailTemplate({ ...DETAILS, invitationUrl: null });

    expect(html).not.toContain("href=");
    expect(html).not.toContain("View invitation");
    expect(html).toContain("Open CollabDocs");
  });
});

describe("formatInvitationExpiry", () => {
  it("formats the date in UTC so every reader sees the same day", () => {
    expect(formatInvitationExpiry(new Date("2026-12-24T23:30:00.000Z"))).toBe("December 24, 2026 (UTC)");
  });
});

describe("existing OTP emails escape the account name", () => {
  it.each([
    ["verification", verificationEmailTemplate],
    ["password reset", passwordResetEmailTemplate],
  ])("%s email", (_label, template) => {
    const html = template(MALICIOUS, "123456");

    expect(html).not.toContain(MALICIOUS);
    expect(html).toContain(`Hello, ${ESCAPED}!`);
    expect(html).toContain("123456");
  });
});
