import { describe, it, expect } from "vitest";
import { FixedWindowRateLimiter } from "./rate-limiter.js";

// SEC-01: the in-process fixed-window limiter. A controllable clock replaces Date.now.

function clock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("FixedWindowRateLimiter (SEC-01)", () => {
  it("allows exactly `max` hits per key in a window, then refuses", () => {
    const c = clock();
    const limiter = new FixedWindowRateLimiter({ windowMs: 60_000, max: 3, now: c.now });

    expect(limiter.hit("a")).toEqual({ allowed: true, remaining: 2 });
    expect(limiter.hit("a")).toEqual({ allowed: true, remaining: 1 });
    expect(limiter.hit("a")).toEqual({ allowed: true, remaining: 0 });
    expect(limiter.hit("a")).toEqual({ allowed: false, retryAfterSeconds: 60 });
    expect(limiter.hit("a").allowed).toBe(false);
  });

  it("reports the seconds left in the window, rounded up", () => {
    const c = clock();
    const limiter = new FixedWindowRateLimiter({ windowMs: 60_000, max: 1, now: c.now });

    limiter.hit("a");
    c.advance(44_500);
    expect(limiter.hit("a")).toEqual({ allowed: false, retryAfterSeconds: 16 });
  });

  it("starts a fresh window once the previous one has ended", () => {
    const c = clock();
    const limiter = new FixedWindowRateLimiter({ windowMs: 60_000, max: 2, now: c.now });

    limiter.hit("a");
    limiter.hit("a");
    expect(limiter.hit("a").allowed).toBe(false);

    c.advance(59_999);
    expect(limiter.hit("a").allowed).toBe(false);

    c.advance(1);
    expect(limiter.hit("a")).toEqual({ allowed: true, remaining: 1 });
  });

  it("counts keys independently", () => {
    const c = clock();
    const limiter = new FixedWindowRateLimiter({ windowMs: 60_000, max: 1, now: c.now });

    expect(limiter.hit("a").allowed).toBe(true);
    expect(limiter.hit("a").allowed).toBe(false);
    expect(limiter.hit("b").allowed).toBe(true);
  });

  it("never holds more than maxKeys windows: sweeps expired ones first", () => {
    const c = clock();
    const limiter = new FixedWindowRateLimiter({
      windowMs: 1_000, max: 1, maxKeys: 3, now: c.now,
    });

    limiter.hit("a");
    limiter.hit("b");
    limiter.hit("c");
    c.advance(1_000); // a, b and c have all expired
    limiter.hit("d");

    expect(limiter.size).toBe(1);
  });

  it("drops the oldest live window when full, keeping memory bounded", () => {
    const c = clock();
    const limiter = new FixedWindowRateLimiter({
      windowMs: 60_000, max: 1, maxKeys: 2, now: c.now,
    });

    limiter.hit("a");
    limiter.hit("b");
    expect(limiter.hit("b").allowed).toBe(false);

    limiter.hit("c"); // full: "a" (oldest) is dropped

    expect(limiter.size).toBe(2);
    expect(limiter.hit("b").allowed).toBe(false); // b's count survived
    expect(limiter.hit("a").allowed).toBe(true); // a was forgotten
  });

  it("reset() forgets every window", () => {
    const c = clock();
    const limiter = new FixedWindowRateLimiter({ windowMs: 60_000, max: 1, now: c.now });

    limiter.hit("a");
    expect(limiter.hit("a").allowed).toBe(false);

    limiter.reset();

    expect(limiter.size).toBe(0);
    expect(limiter.hit("a").allowed).toBe(true);
  });

  it("rejects invalid configuration", () => {
    expect(() => new FixedWindowRateLimiter({ windowMs: 0, max: 1 })).toThrow("windowMs");
    expect(() => new FixedWindowRateLimiter({ windowMs: 1_000, max: 0 })).toThrow("max");
    expect(() => new FixedWindowRateLimiter({ windowMs: 1_000, max: 1.5 })).toThrow("max");
    expect(
      () => new FixedWindowRateLimiter({ windowMs: 1_000, max: 1, maxKeys: 0 }),
    ).toThrow("maxKeys");
  });
});
