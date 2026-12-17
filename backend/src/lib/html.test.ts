import { describe, it, expect } from "vitest";
import { escapeHtml } from "./html.js";

describe("escapeHtml", () => {
  it("escapes every HTML-special character", () => {
    expect(escapeHtml(`<a href="x" title='y'>Tom & Jerry</a>`)).toBe(
      "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;Tom &amp; Jerry&lt;/a&gt;",
    );
  });

  it("leaves ordinary text, including non-ASCII, unchanged", () => {
    expect(escapeHtml("Product Team — Café 2026")).toBe("Product Team — Café 2026");
  });

  it("does not double-escape by accident: an ampersand is always escaped once", () => {
    expect(escapeHtml("&amp;")).toBe("&amp;amp;");
  });
});
