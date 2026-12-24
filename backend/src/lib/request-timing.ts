import { AsyncLocalStorage } from "node:async_hooks";
import type { NextFunction, Request, Response } from "express";
import { logger } from "./logger.js";

/*
 * How long each request takes, and how many calls to the database it makes: mostly it waits for
 * those, one after another. Only the route is logged, never ids, search words or content.
 */

interface Timing {
  databaseCalls: number;
  newConnections: number;
}

const current = new AsyncLocalStorage<Timing>();

/** Called for every statement sent to the database (lib/prisma.ts). */
export function countDatabaseCall(): void {
  const timing = current.getStore();
  if (timing) timing.databaseCalls += 1;
}

/** Called for every connection opened: that takes several trips to the database by itself. */
export function countNewConnection(): void {
  const timing = current.getStore();
  if (timing) timing.newConnections += 1;
}

/** Runs the work and counts what it does; `report` logs that, up to the moment it is called. */
export function measure<T>(run: (report: (what: string) => void) => T): T {
  const timing: Timing = { databaseCalls: 0, newConnections: 0 };
  const start = performance.now();
  const report = (what: string) => {
    const ms = Math.round(performance.now() - start);
    logger.info(
      `[timing] ${what}: ${ms} ms, database calls: ${timing.databaseCalls}, new connections: ${timing.newConnections}`,
    );
  };
  return current.run(timing, () => run(report));
}

/** Logs every answered API request. */
export function requestTiming(req: Request, res: Response, next: NextFunction): void {
  const { method } = req;
  measure((report) => {
    res.on("finish", () => {
      // The pattern ("/:workspaceId/documents"), not the address; refused before a route: none
      const route = (req.route as { path?: unknown } | undefined)?.path;
      if (typeof route === "string") report(`${method} ${route} ${res.statusCode}`);
    });
    next();
  });
}
