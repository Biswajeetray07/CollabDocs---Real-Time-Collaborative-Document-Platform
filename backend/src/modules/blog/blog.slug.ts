import { randomBytes } from "node:crypto";

const MAX_TITLE_PART = 60;

/**
 * A post's public address, from its title: "Why we moved to Postgres!" becomes
 * "why-we-moved-to-postgres-3f9a1c2b". The random end lets two posts have the same title without
 * telling anyone that the other exists.
 */
export function createSlug(title: string): string {
  const words = title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "") // é is now e and an accent: keep the e
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, MAX_TITLE_PART)
    .replace(/^-+|-+$/g, "");
  return `${words || "post"}-${randomBytes(4).toString("hex")}`;
}
