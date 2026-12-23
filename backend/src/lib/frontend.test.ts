import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { frontendRouter, isPageRequest, PAGE_CSP } from "./frontend.js";

describe("isPageRequest", () => {
  it("treats app routes as pages", () => {
    expect(isPageRequest("GET", "/")).toBe(true);
    expect(isPageRequest("GET", "/w/abc/d/xyz")).toBe(true);
    expect(isPageRequest("HEAD", "/login")).toBe(true);
  });

  it("never treats API, Socket.IO, health or file requests as pages", () => {
    expect(isPageRequest("GET", "/api")).toBe(false);
    expect(isPageRequest("GET", "/api/unknown")).toBe(false);
    expect(isPageRequest("GET", "/socket.io/")).toBe(false);
    expect(isPageRequest("GET", "/health")).toBe(false);
    expect(isPageRequest("GET", "/assets/missing-abc123.js")).toBe(false);
    expect(isPageRequest("POST", "/login")).toBe(false);
  });
});

describe("frontendRouter", () => {
  let dist: string;
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    dist = mkdtempSync(path.join(tmpdir(), "collabdocs-dist-"));
    mkdirSync(path.join(dist, "assets"));
    writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>app</title>");
    writeFileSync(path.join(dist, "assets", "index-abc123.js"), "console.log(1)");
    writeFileSync(path.join(dist, "favicon.svg"), "<svg></svg>");

    const app = express();
    app.use(frontendRouter(dist));
    app.use((_req, res) => {
      res.status(404).json({ notFound: true });
    });

    server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dist, { recursive: true, force: true });
  });

  it("answers an app route with index.html, the page policy and no-cache", async () => {
    const res = await fetch(`${baseUrl}/w/abc/d/xyz`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<title>app</title>");
    expect(res.headers.get("content-security-policy")).toBe(PAGE_CSP);
    expect(res.headers.get("cache-control")).toBe("no-cache");
  });

  it("caches hashed assets for a year", async () => {
    const res = await fetch(`${baseUrl}/assets/index-abc123.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("immutable");
  });

  it("serves public files", async () => {
    const res = await fetch(`${baseUrl}/favicon.svg`);
    expect(res.status).toBe(200);
  });

  it("leaves unknown API routes and missing files to the 404 handler", async () => {
    expect((await fetch(`${baseUrl}/api/unknown`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/assets/missing-abc123.js`)).status).toBe(404);
  });

  it("refuses to start without a build", () => {
    expect(() => frontendRouter(path.join(dist, "missing"))).toThrow(/Frontend build not found/);
  });
});
