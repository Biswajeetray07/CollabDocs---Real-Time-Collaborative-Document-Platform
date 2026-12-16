/**
 * Structurally compares two JSON-compatible values for deep equality.
 *
 * Invariants:
 * 1. Independent of object key insertion order ({ a: 1, b: 2 } === { b: 2, a: 1 }).
 * 2. Strict on array ordering ([1, 2] !== [2, 1]), preserving document block sequences.
 * 3. Does not rely on fragile JSON.stringify() byte comparisons.
 */
export function isJsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;

  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) {
    return false;
  }

  if (Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }

  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!isJsonEqual(a[i], b[i])) return false;
    }
    return true;
  }

  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;

  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);

  if (keysA.length !== keysB.length) return false;

  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key)) {
      return false;
    }
    if (!isJsonEqual(objA[key], objB[key])) {
      return false;
    }
  }

  return true;
}
