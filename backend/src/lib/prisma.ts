import { PrismaClient } from "../generated/prisma/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { env } from "../config/env.js";
import { logger } from "./logger.js";
import { countDatabaseCall, countNewConnection } from "./request-timing.js";

const { Pool } = pg;

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  pgPool?: pg.Pool;
};

export const pool =
  globalForPrisma.pgPool ??
  new Pool({
    connectionString: env.DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 15_000,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });

// Handle idle client errors gracefully to prevent unhandled node process crashes
pool.on("error", (err) => {
  logger.warn(
    { err: err.message },
    "PostgreSQL pool client encountered an idle connection error",
  );
});

// Counts what each request asks of the database, for its line in the log (request-timing.ts)
pool.on("connect", (client) => {
  countNewConnection();
  const { query } = client;
  client.query = ((...args: unknown[]) => {
    countDatabaseCall();
    return Reflect.apply(query, client, args) as unknown;
  }) as typeof client.query;
});

/**
 * Default limits for every interactive transaction ($transaction(async (tx) => ...)) that does
 * not pass its own. Prisma's defaults (2 s to start, 5 s to finish) are too tight for Neon: a
 * suspended compute can take several seconds to wake, and a transaction that runs out of time
 * is rolled back and fails the request. maxWait matches the pool's connectionTimeoutMillis.
 * A transaction that still expires is answered as a retryable 503 (see error.middleware).
 */
export const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 15_000 } as const;

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter: new PrismaPg(pool),
    transactionOptions: TRANSACTION_OPTIONS,
    log:
      env.NODE_ENV === "development" ? ["query", "error", "warn"] : ["error"],
  });

if (env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
  globalForPrisma.pgPool = pool;
}

export default prisma;
