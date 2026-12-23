import http from "node:http";
import app from "./app.js";
import { env } from "./config/env.js";
import prisma, { pool } from "./lib/prisma.js";
import { logger } from "./lib/logger.js";
import { verifyTransporter } from "./config/mail/config.js";
import { initSocketServer, closeSocketServer } from "./lib/socket.js";
import { socketConnectionHandlers, collaborationSessions } from "./socket-handlers.js";
import { startRetentionCleanupSchedule } from "./lib/retention-cleanup.js";
import { registerActivitySink } from "./modules/activity/activity.recorder.js";
import { activityService } from "./modules/activity/activity.service.js";
import { startActivityRetentionSchedule } from "./modules/activity/activity.retention.js";
import { registerWorkspaceChangeNotifier } from "./modules/workspace-events/workspace-changes.js";
import { socketWorkspaceChangeNotifier } from "./modules/workspace-events/workspace-changes.socket-notifier.js";
import { resolveAppUrl } from "./config/app-url.js";
import { registerInvitationMailer } from "./modules/workspace-invitations/invitation-mailer.js";
import { emailService } from "./service/email/email.service.js";

// Workspace activity feed: services record through activityRecorder, stored by activityService
registerActivitySink(activityService);

// Live lists: after each workspace change, members' open tabs get `workspace:changed`
registerWorkspaceChangeNotifier(socketWorkspaceChangeNotifier);

// Invitation emails: sent through the SMTP transporter, with links to the frontend (APP_URL)
const appUrl = resolveAppUrl(env);
registerInvitationMailer(emailService, appUrl);
if (appUrl === null) {
  logger.warn(
    "APP_URL is not set: invitation emails will be sent without a link to the app. Set APP_URL to the frontend origin.",
  );
}

// Hosting platforms put a proxy in front of the app; without TRUST_PROXY everyone looks like that proxy
if (env.NODE_ENV === "production" && env.TRUST_PROXY === undefined) {
  logger.warn(
    "TRUST_PROXY is not set: behind a reverse proxy, all visitors share one address and its rate limits (for example 5 sign-ups per hour in total). Set TRUST_PROXY to the number of proxies in front of the app, or to 0 if there are none.",
  );
}

const startServer = async () => {
  let stopRetentionCleanup: (() => void) | null = null;
  let stopActivityRetention: (() => void) | null = null;

  try {
    // 1. Verify database connection with an actual query (Fail-Fast)
    await prisma.$queryRawUnsafe("SELECT 1");
    logger.info("Connected to PostgreSQL database");

    // 2. Verify email transporter
    await verifyTransporter();

    // 3. Create HTTP server and initialize central Socket.IO instance
    const httpServer = http.createServer(app);
    initSocketServer(httpServer, undefined, socketConnectionHandlers);
    logger.info("Socket.IO server initialized");

    // DATA-07: expired session/OTP retention cleanup — first run now (not awaited), then every 24h
    stopRetentionCleanup = startRetentionCleanupSchedule();
    // Workspace activity older than 60 days — first run now (not awaited), then every 24h
    stopActivityRetention = startActivityRetentionSchedule();

    httpServer.listen(env.PORT, () => {
      logger.info(
        `CollabDocs server running on http://localhost:${env.PORT} in ${env.NODE_ENV} mode`,
      );
    });

    // 4. Safe and idempotent database disposal helper
    let isDbClosed = false;
    const closeDatabase = async () => {
      if (isDbClosed) return;
      isDbClosed = true;

      try {
        await prisma.$disconnect();
      } catch (err) {
        logger.error({ err }, "Error disconnecting Prisma client");
      }

      try {
        if (!pool.ending && !pool.ended) {
          await pool.end();
        }
      } catch (err) {
        logger.error({ err }, "Error ending PostgreSQL pool");
      }
    };

    // 5. Graceful shutdown with idempotency and force-kill timeout
    let isShuttingDown = false;

    const shutdown = async (signal: string) => {
      if (isShuttingDown) return;
      isShuttingDown = true;

      logger.info(`Received ${signal}. Starting graceful shutdown...`);

      setTimeout(() => {
        logger.error("Forcefully shutting down due to timeout...");
        process.exit(1);
      }, 10_000).unref();

      // Stop scheduling cleanup runs before the database connection is closed
      stopRetentionCleanup?.();
      stopRetentionCleanup = null;
      stopActivityRetention?.();
      stopActivityRetention = null;

      // Save open collaborative documents while sockets and the database are still up
      try {
        await collaborationSessions.shutdown();
        logger.info("Collaboration sessions saved.");
      } catch (err) {
        logger.error({ err }, "Error saving collaboration sessions during shutdown");
      }

      try {
        await closeSocketServer();
        logger.info("Socket.IO and HTTP server closed.");
      } catch (err) {
        logger.error({ err }, "Error closing Socket.IO server");
        if (httpServer.listening) {
          await new Promise<void>((resolve) => {
            httpServer.close(() => resolve());
          });
          logger.info("HTTP server closed.");
        }
      }

      await closeDatabase();
      logger.info("Database disconnected.");
      process.exit(0);
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  } catch (error) {
    logger.error({ err: error }, "Failed to start server");
    stopRetentionCleanup?.();
    stopActivityRetention?.();
    try {
      await closeSocketServer();
    } catch {
      // Ignore socket cleanup error on initial failure
    }
    try {
      await prisma.$disconnect();
      if (!pool.ending && !pool.ended) {
        await pool.end();
      }
    } catch {
      // Ignore cleanup error on initial failure
    }
    process.exit(1);
  }
};

startServer();
