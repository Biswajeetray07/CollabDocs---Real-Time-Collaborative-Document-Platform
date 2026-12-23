import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { PAGE_CSP } from "../../lib/frontend.js";
import { blogPageRouter, withPostPreview } from "./blog.page.js";
import { blogService } from "./blog.service.js";

// What a link to a published post shows elsewhere. No database.

vi.mock("./blog.service.js", () => ({ blogService: { getPublicPreview: vi.fn() } }));

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta name="description" content="CollabDocs: write together." />
    <title>CollabDocs</title>
  </head>
  <body><div id="root"></div></body>
</html>`;

const post = { title: "Why we moved", summary: "Half the load time", author: "Asha" };
const SLUG = "why-we-moved-3f9a1c2b";
const URL = `https://app.example.com/blog/${SLUG}`;

describe("withPostPreview", () => {
  it("puts the post's title, summary, author and address in the head", () => {
    const html = withPostPreview(PAGE, post, URL);
    expect(html).toContain("<title>Why we moved – CollabDocs</title>");
    expect(html).toContain('<meta property="og:title" content="Why we moved" />');
    expect(html).toContain('<meta property="og:description" content="Half the load time" />');
    expect(html).toContain('<meta name="author" content="Asha" />');
    expect(html).toContain(`<meta property="og:url" content="${URL}" />`);
    expect(html).toContain('<div id="root"></div>');
  });

  it("replaces the app's own description instead of adding a second one", () => {
    const html = withPostPreview(PAGE, post, URL);
    expect(html.match(/name="description"/g)).toHaveLength(1);
    expect(html).not.toContain("write together");
  });

  it("escapes what people wrote", () => {
    const html = withPostPreview(
      PAGE,
      { title: "</title><script>alert(1)</script>", summary: '"><img src=x>', author: "A & B" },
      URL,
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain('content="A &amp; B"');
  });

  it("keeps a title with $ signs as it is", () => {
    const html = withPostPreview(PAGE, { ...post, title: "Saving $$ and $' daily" }, URL);
    expect(html).toContain("<title>Saving $$ and $&#39; daily – CollabDocs</title>");
  });

  it("names the author when there is no summary, and leaves out an unknown address", () => {
    const html = withPostPreview(PAGE, { ...post, summary: "" }, null);
    expect(html).toContain('<meta property="og:description" content="A post by Asha" />');
    expect(html).not.toContain("og:url");
  });
});

describe("GET /blog/:slug", () => {
  let dist: string;
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    dist = mkdtempSync(path.join(tmpdir(), "collabdocs-blog-"));
    writeFileSync(path.join(dist, "index.html"), PAGE);

    const app = express();
    app.use(blogPageRouter("https://app.example.com", dist));
    // Stands in for frontendRouter
    app.use((_req, res) => {
      res.send("plain page");
    });
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dist, { recursive: true, force: true });
  });

  beforeEach(() => {
    vi.mocked(blogService.getPublicPreview).mockReset();
  });

  it("answers with the post's preview, the page policy and no-cache", async () => {
    vi.mocked(blogService.getPublicPreview).mockResolvedValue(post);
    const res = await fetch(`${baseUrl}/blog/${SLUG}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("content-security-policy")).toBe(PAGE_CSP);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    const html = await res.text();
    expect(html).toContain('content="Why we moved"');
    expect(html).toContain(`content="${URL}"`);
  });

  it("leaves a post that is not public to the plain page", async () => {
    vi.mocked(blogService.getPublicPreview).mockResolvedValue(null);
    expect(await (await fetch(`${baseUrl}/blog/${SLUG}`)).text()).toBe("plain page");
  });

  it("does not look up an address no post could have", async () => {
    expect(await (await fetch(`${baseUrl}/blog/Not_A_Slug`)).text()).toBe("plain page");
    expect(blogService.getPublicPreview).not.toHaveBeenCalled();
  });

  it("still gives the reader the page when the preview fails", async () => {
    vi.mocked(blogService.getPublicPreview).mockRejectedValue(new Error("database is down"));
    const res = await fetch(`${baseUrl}/blog/${SLUG}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("plain page");
  });
});
