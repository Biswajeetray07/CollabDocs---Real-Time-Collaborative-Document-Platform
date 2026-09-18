import app from "./app.js";
import { env } from "./config/env.js";
import prisma from "./lib/prisma.js";
import { logger } from "./lib/logger.js";
import { verifyTransporter } from "./config/mail/config.js";

const startServer = async () => {
  try {
    // 1. Verify database connection (Fail-Fast)
    await prisma.$connect();
    logger.info(" Connected to PostgreSQL database");

    // 2. Verify email transporter
    await verifyTransporter();

    // 3. Start HTTP server only after infrastructure is ready
    const server = app.listen(env.PORT, () => {
      logger.info(
        ` CollabDocs server running on http://localhost:${env.PORT} in ${env.NODE_ENV} mode`
      );
    });

    // 4. Graceful shutdown with idempotency and force-kill timeout
    let isShuttingDown = false;

    const shutdown = async (signal: string) => {
      if (isShuttingDown) return;
      isShuttingDown = true;

      logger.info(`Received ${signal}. Starting graceful shutdown...`);

      setTimeout(() => {
        logger.error("Forcefully shutting down due to timeout...");
        process.exit(1);
      }, 10_000).unref();

      server.close(async () => {
        logger.info("HTTP server closed.");
        await prisma.$disconnect();
        logger.info("Database disconnected.");
        process.exit(0);
      });
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  } catch (error) {
    logger.error({ err: error }, "Failed to start server");
    await prisma.$disconnect();
    process.exit(1);
  }
};

startServer();
