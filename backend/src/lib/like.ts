/**
 * Escapes the LIKE/ILIKE wildcards (`%`, `_`) and the escape character (`\`), so `term` matches
 * only itself. Needed for Prisma filters with `mode: "insensitive"` too: Prisma turns them into
 * ILIKE without escaping, so "Notes_1" would also match "Notes 1".
 */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (char) => `\\${char}`);
}
