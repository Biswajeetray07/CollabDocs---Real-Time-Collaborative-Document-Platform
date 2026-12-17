import { escapeHtml } from "../../lib/html.js";

export const passwordResetEmailTemplate = (name: string, otp: string) => `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Reset your password - CollabDocs</title>
  <style>
    body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #f4f7f6; margin: 0; padding: 0; }
    .container { max-width: 600px; margin: 40px auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; box-shadow: 0 4px 10px rgba(0,0,0,0.1); }
    .header { background-color: #ef4444; color: #ffffff; padding: 30px 20px; text-align: center; }
    .header h1 { margin: 0; font-size: 24px; font-weight: 600; }
    .content { padding: 40px 30px; color: #333333; line-height: 1.6; }
    .content h2 { color: #1f2937; margin-top: 0; font-size: 20px; }
    .otp-box { background-color: #fef2f2; border: 1px dashed #ef4444; border-radius: 6px; padding: 20px; text-align: center; margin: 30px 0; }
    .otp-code { font-size: 32px; font-weight: 700; color: #ef4444; letter-spacing: 4px; margin: 0; }
    .security-note { font-size: 14px; color: #6b7280; margin-top: 20px; background-color: #fffbeb; padding: 15px; border-left: 4px solid #f59e0b; border-radius: 4px; }
    .footer { background-color: #f9fafb; padding: 20px; text-align: center; font-size: 13px; color: #9ca3af; border-top: 1px solid #e5e7eb; }
    .footer p { margin: 5px 0; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>Password Reset Request</h1>
    </div>
    <div class="content">
      <h2>Hello, ${escapeHtml(name)}!</h2>
      <p>We received a request to reset the password for your CollabDocs account. Please use the verification code below to authorize this change.</p>
      
      <div class="otp-box">
        <p class="otp-code">${otp}</p>
      </div>
      
      <p>This code will expire in <strong>10 minutes</strong>.</p>
      
      <div class="security-note">
        <strong>Security Notice:</strong> If you did not request a password reset, you can safely ignore this email. Your password will remain unchanged.
      </div>
    </div>
    <div class="footer">
      <p>&copy; ${new Date().getFullYear()} CollabDocs. All rights reserved.</p>
    </div>
  </div>
</body>
</html>
`;
