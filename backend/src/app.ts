import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import { env } from "./config/env.js";
import { buildCorsOptions } from "./config/cors.js";
import { errorHandler } from "./middleware/error.middleware.js";
import { securityHeaders } from "./middleware/security-headers.middleware.js";
import { NotFoundError } from "./errors/app.error.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { userRouter } from "./modules/user/user.routes.js";
import { workspaceRouter } from "./modules/workspace/workspace.routes.js";
import { membershipRouter } from "./modules/memberships/membership.routes.js";
import { folderRouter } from "./modules/folders/folder.routes.js";
import { documentRouter, sharedWithMeRouter } from "./modules/documents/document.routes.js";
import { documentAccessRouter } from "./modules/document-access/document-access.routes.js";
import { documentContentRouter } from "./modules/document-content/document-content.routes.js";
import { documentVersionRouter } from "./modules/document-versions/document-version.routes.js";
import { commentRouter } from "./modules/comments/comment.routes.js";
import { notificationRouter } from "./modules/notifications/notification.routes.js";
import { workspaceInvitationRouter } from "./modules/workspace-invitations/workspace-invitation.routes.js";
import { workspaceChatRouter } from "./modules/workspace-chat/workspace-chat.routes.js";
import { recentDocumentRouter } from "./modules/recent-documents/recent-document.routes.js";
import { searchRouter, workspaceSearchRouter } from "./modules/search/search.routes.js";
import { activityRouter } from "./modules/activity/activity.routes.js";
const app = express();

// SEC-07: do not advertise the framework (Express sends "X-Powered-By: Express" by default)
app.disable("x-powered-by");

// SEC-01/SEC-07: behind a reverse proxy, trust exactly TRUST_PROXY hops so req.ip is the real
// client (rate-limit keys, Session.ipAddress). Unset: Express default, proxies not trusted.
if (env.TRUST_PROXY !== undefined) {
  app.set("trust proxy", env.TRUST_PROXY);
}

// Global Middleware
// SEC-07: security headers first, so every response (preflights, parser errors, 404s and
// errors included) carries them.
app.use(securityHeaders);
// API-01: CORS runs before body parsing and routes, so preflights are answered before
// authentication and every response from an allowed origin (including parser and error
// responses) carries its headers.
app.use(cors(buildCorsOptions(env)));
app.use(express.json({ limit: "500kb" }));
app.use(cookieParser());

// Health Check Route
app.get("/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    timestamp: new Date().toISOString(),
  });
});

// API Routes
app.use("/api/auth", authRouter);
app.use("/api/users", userRouter);
app.use("/api/workspaces", workspaceRouter);
app.use("/api/workspaces", membershipRouter);
app.use("/api/workspaces", folderRouter);
app.use("/api/workspaces", documentRouter);
app.use("/api/workspaces", documentAccessRouter);
app.use("/api/workspaces", workspaceChatRouter);
app.use("/api/workspaces", workspaceSearchRouter);
app.use("/api/workspaces", activityRouter);
app.use("/api/search", searchRouter);
app.use("/api/documents", sharedWithMeRouter);
app.use("/api/documents", recentDocumentRouter);
app.use("/api/documents", documentContentRouter);
app.use("/api/documents", documentVersionRouter);
app.use("/api/comments", commentRouter);
app.use("/api/notifications", notificationRouter);
app.use("/api", workspaceInvitationRouter);

// 404 Handler for any undefined route
app.use((req, res, next) => {
  next(new NotFoundError(`Route not found: ${req.method} ${req.originalUrl}`));
});

// Global Error Handler (MUST BE LAST)
app.use(errorHandler);

export default app;
