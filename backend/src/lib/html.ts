const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * Escapes text for an HTML body or a quoted attribute value. Every user-entered value placed
 * in an email (names, workspace names) must go through this: otherwise a name such as
 * `<a href="...">Verify your account</a>` would turn our own email into a phishing message.
 * The same goes for a public page (blog.page.ts), where it could run as a script.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}
