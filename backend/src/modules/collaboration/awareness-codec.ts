/**
 * Reads and writes y-protocols awareness updates, so the server can inspect and rewrite each
 * entry (which client, which state) before applying it.
 *
 * Wire format (lib0 encoding, as produced by y-protocols' encodeAwarenessUpdate):
 *   varUint entryCount
 *   entryCount × { varUint clientID, varUint clock, varString JSON.stringify(state | null) }
 * varUint: 7 bits per byte, little-endian, high bit = "more bytes follow".
 * varString: varUint UTF-8 byte length, then the bytes.
 */

export interface AwarenessEntry {
  clientId: number;
  clock: number;
  /** null removes the client's presence. */
  state: unknown;
}

export class AwarenessDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AwarenessDecodeError";
  }
}

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
const utf8Encoder = new TextEncoder();

class Reader {
  private pos = 0;
  constructor(private readonly bytes: Uint8Array) {}

  get done(): boolean {
    return this.pos >= this.bytes.length;
  }

  varUint(): number {
    let value = 0;
    let multiplier = 1;
    for (;;) {
      const byte = this.bytes[this.pos++];
      if (byte === undefined) {
        throw new AwarenessDecodeError("Unexpected end of awareness update");
      }
      value += (byte & 0x7f) * multiplier;
      if (byte < 0x80) {
        return value;
      }
      multiplier *= 128;
      if (value > Number.MAX_SAFE_INTEGER) {
        throw new AwarenessDecodeError("Integer too large in awareness update");
      }
    }
  }

  varString(): string {
    const length = this.varUint();
    if (this.pos + length > this.bytes.length) {
      throw new AwarenessDecodeError("Unexpected end of awareness update");
    }
    const slice = this.bytes.subarray(this.pos, this.pos + length);
    this.pos += length;
    try {
      return utf8Decoder.decode(slice);
    } catch {
      throw new AwarenessDecodeError("Invalid UTF-8 in awareness update");
    }
  }
}

function writeVarUint(out: number[], value: number): void {
  let rest = value;
  while (rest > 0x7f) {
    out.push(0x80 | (rest & 0x7f));
    rest = Math.floor(rest / 128);
  }
  out.push(rest & 0x7f);
}

/** Decodes an awareness update. Throws AwarenessDecodeError if it is malformed. */
export function decodeAwarenessUpdate(update: Uint8Array): AwarenessEntry[] {
  const reader = new Reader(update);
  const count = reader.varUint();
  const entries: AwarenessEntry[] = [];

  for (let i = 0; i < count; i++) {
    if (reader.done) {
      throw new AwarenessDecodeError("Unexpected end of awareness update");
    }
    const clientId = reader.varUint();
    const clock = reader.varUint();
    const json = reader.varString();
    let state: unknown;
    try {
      state = JSON.parse(json);
    } catch {
      throw new AwarenessDecodeError("Invalid JSON state in awareness update");
    }
    entries.push({ clientId, clock, state });
  }

  if (!reader.done) {
    throw new AwarenessDecodeError("Trailing bytes in awareness update");
  }
  return entries;
}

/** Encodes entries in the same format (readable by y-protocols' applyAwarenessUpdate). */
export function encodeAwarenessEntries(entries: readonly AwarenessEntry[]): Uint8Array {
  const out: number[] = [];
  writeVarUint(out, entries.length);
  for (const entry of entries) {
    writeVarUint(out, entry.clientId);
    writeVarUint(out, entry.clock);
    const json = utf8Encoder.encode(JSON.stringify(entry.state ?? null));
    writeVarUint(out, json.length);
    for (const byte of json) {
      out.push(byte);
    }
  }
  return Uint8Array.from(out);
}
