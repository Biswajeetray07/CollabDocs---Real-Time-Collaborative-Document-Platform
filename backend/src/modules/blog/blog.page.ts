import { readFile } from "node:fs/promises";
import path from "node:path";
import { Router, type NextFunction, type Request, type Response } from "express";
import { TooManyRequestsError } from "../../errors/app.error.js";
import { FRONTEND_DIST, setPageHeaders } from "../../lib/frontend.js";
import { escapeHtml } from "../../lib/html.js";
import { logger } from "../../lib/logger.js";
import { clientIp, rateLimit } from "../../middleware/rate-limit.middleware.js";
import type { PublicPostPreview } from "./blog.repository.js";
import { blogService } from "./blog.service.js";
import { publicPostParamsSchema } from "./blog.validator.js";

/**
 * The app's page with the post's own title and summary in its head. Sites that show a preview of
 * a link (LinkedIn, WhatsApp, Slack...) read only this HTML: they do not run the app.
 * `url` is the post's public address; null when the app's own address is not known.
 */
export function withPostPreview(html: string, post: PublicPostPreview, url: string | null): string {
  const title = escapeHtml(post.title);
  const description = escapeHtml(
    post.summary || (post.author ? `A post by ${post.author}` : "A post on CollabDocs"),
  );
  const tags = [
    `<meta name="description" content="${description}" />`,
    post.author && `<meta name="author" content="${escapeHtml(post.author)}" />`,
    `<meta property="og:type" content="article" />`,
    `<meta property="og:site_name" content="CollabDocs" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    url && `<meta property="og:url" content="${escapeHtml(url)}" />`,
    `<meta name="twitter:card" content="summary" />`,
  ].filter(Boolean);

  // Replaced through functions: in a plain string, "$&" in a title would mean something else
  return html
    .replace(/<meta name="description"[^>]*>\s*/, "")
    .replace(/<title>[^<]*<\/title>/, () => `<title>${title} – CollabDocs</title>`)
    .replace("</head>", () => `  ${tags.join("\n    ")}\n  </head>`);
}

/**
 * Production: GET /blog/:slug with the post's preview. Mounted before frontendRouter, which
 * answers with the plain page whenever there is nothing to add (no such post, or a failure).
 */
export function blogPageRouter(appUrl: string | null, dist: string = FRONTEND_DIST): Router {
  const router = Router();

  // Its own count, beside the one for reading the post itself (blog.routes.ts)
  const pageIpLimit = rateLimit({
    name: "post-page:ip",
    windowMs: 60 * 1000,
    max: 120,
    key: (req) => `ip|${clientIp(req)}`,
  });

  router.get("/blog/:slug", pageIpLimit, async (req, res, next) => {
    const params = publicPostParamsSchema.safeParse(req.params);
    if (!params.success) return next();
    const { slug } = params.data;

    const post = await blogService.getPublicPreview(slug);
    if (!post) return next();

    const html = await readFile(path.join(dist, "index.html"), "utf8");
    setPageHeaders(res);
    res.type("html").send(withPostPreview(html, post, appUrl && `${appUrl}/blog/${slug}`));
  });

  // A missing preview must never cost a reader the page
  router.use((err: unknown, _req: Request, _res: Response, next: NextFunction) => {
    if (!(err instanceof TooManyRequestsError)) {
      logger.error({ err }, "Could not add the preview to a blog post's page");
    }
    next();
  });

  return router;
}
