import { escapeHtml } from "../../lib/html.js";

export const verificationEmailTemplate = (name: string, otp: string) => `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Verify your email - CollabDocs</title>
  <style>
    body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #f4f7f6; margin: 0; padding: 0; }
    .container { max-width: 600px; margin: 40px auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; box-shadow: 0 4px 10px rgba(0,0,0,0.1); }
    .header { background-color: #4338ca; color: #ffffff; padding: 30px 20px; text-align: center; }
    .header h1 { margin: 0; font-size: 24px; font-weight: 600; }
    .content { padding: 40px 30px; color: #333333; line-height: 1.6; }
    .content h2 { color: #1f2937; margin-top: 0; font-size: 20px; }
    .otp-box { background-color: #f3f4f6; border: 1px dashed #4338ca; border-radius: 6px; padding: 20px; text-align: center; margin: 30px 0; }
    .otp-code { font-size: 32px; font-weight: 700; color: #4338ca; letter-spacing: 4px; margin: 0; }
    .security-note { font-size: 14px; color: #6b7280; margin-top: 20px; background-color: #fffbeb; padding: 15px; border-left: 4px solid #f59e0b; border-radius: 4px; }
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
      <h2>Hello, ${escapeHtml(name)}!</h2>
      <p>Thank you for signing up for CollabDocs. To complete your registration and secure your account, please verify your email address using the code below.</p>
      
      <div class="otp-box">
        <p class="otp-code">${otp}</p>
      </div>
      
      <p>This code will expire in <strong>10 minutes</strong>.</p>
      
      <div class="security-note">
        <strong>Security Notice:</strong> Never share this code with anyone. CollabDocs employees will never ask for your OTP.
      </div>
    </div>
    <div class="footer">
      <p>&copy; ${new Date().getFullYear()} CollabDocs. All rights reserved.</p>
      <p>If you didn't create an account, you can safely ignore this email.</p>
    </div>
  </div>
</body>
</html>
`;
