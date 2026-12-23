import { describe, it, expect } from "vitest";
import { escapeLike } from "./like.js";

describe("escapeLike", () => {
  it("leaves plain text as it is", () => {
    expect(escapeLike("Q3 plan (final).")).toBe("Q3 plan (final).");
  });

  it("escapes %, _ and backslashes, including a trailing one", () => {
    expect(escapeLike("Notes_1")).toBe("Notes\\_1");
    expect(escapeLike("100%")).toBe("100\\%");
    expect(escapeLike("C:\\")).toBe("C:\\\\");
  });
});
