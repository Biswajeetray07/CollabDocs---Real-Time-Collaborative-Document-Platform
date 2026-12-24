import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { logger } from "./logger.js";
import { countDatabaseCall, countNewConnection, measure, requestTiming } from "./request-timing.js";

let info: MockInstance;

beforeEach(() => {
  info = vi.spyOn(logger, "info").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const lines = () => info.mock.calls.map(([line]) => String(line));

describe("measure", () => {
  it("counts the calls of each piece of work apart, also when they run at the same time", async () => {
    const work = (name: string, calls: number) =>
      measure(async (report) => {
        countNewConnection();
        for (let call = 0; call < calls; call += 1) {
          await wait(1);
          countDatabaseCall();
        }
        report(name);
      });
    await Promise.all([work("one", 1), work("three", 3)]);

    expect(lines()).toHaveLength(2);
    expect(lines()).toContainEqual(
      expect.stringMatching(/one: \d+ ms, database calls: 1, new connections: 1$/),
    );
    expect(lines()).toContainEqual(
      expect.stringMatching(/three: \d+ ms, database calls: 3, new connections: 1$/),
    );
  });

  it("ignores calls made outside of a request", () => {
    expect(() => countDatabaseCall()).not.toThrow();
    expect(info).not.toHaveBeenCalled();
  });
});

describe("requestTiming", () => {
  it("logs the route, without the ids and search words of the address", async () => {
    const app = express();
    app.use(requestTiming);
    app.get("/documents/:documentId", (_req, res) => {
      countDatabaseCall();
      res.sendStatus(204);
    });
    const server = app.listen(0);
    try {
      await new Promise((resolve) => server.once("listening", resolve));
      const { port } = server.address() as AddressInfo;
      await fetch(`http://127.0.0.1:${port}/documents/secret-id?q=secret-word`);
      await vi.waitFor(() => expect(info).toHaveBeenCalled());
    } finally {
      server.close();
    }

    expect(lines()[0]).toMatch(/GET \/documents\/:documentId 204: \d+ ms, database calls: 1,/);
    expect(lines()[0]).not.toContain("secret");
  });
});
