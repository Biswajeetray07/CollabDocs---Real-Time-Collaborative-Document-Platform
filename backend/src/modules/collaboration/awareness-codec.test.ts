import { describe, it, expect } from "vitest";
import * as Y from "yjs";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import {
  AwarenessDecodeError,
  decodeAwarenessUpdate,
  encodeAwarenessEntries,
} from "./awareness-codec.js";

// The codec must read exactly what y-protocols writes, and write what y-protocols reads.

function clientAwareness(state: Record<string, unknown>): Awareness {
  const awareness = new Awareness(new Y.Doc());
  awareness.setLocalState(state);
  return awareness;
}

describe("awareness codec", () => {
  it("decodes an update produced by y-protocols", () => {
    const awareness = clientAwareness({ user: { name: "Ada", color: "#123456" }, cursor: { anchor: 7 } });
    awareness.setLocalStateField("cursor", { anchor: 9 }); // clock advances

    const entries = decodeAwarenessUpdate(encodeAwarenessUpdate(awareness, [awareness.clientID]));

    expect(entries).toEqual([
      {
        clientId: awareness.clientID,
        clock: awareness.meta.get(awareness.clientID)!.clock,
        state: { user: { name: "Ada", color: "#123456" }, cursor: { anchor: 9 } },
      },
    ]);
    awareness.destroy();
  });

  it("decodes a removal (null state)", () => {
    const awareness = clientAwareness({ a: 1 });
    const clientId = awareness.clientID;
    awareness.setLocalState(null);

    expect(decodeAwarenessUpdate(encodeAwarenessUpdate(awareness, [clientId]))).toEqual([
      { clientId, clock: awareness.meta.get(clientId)!.clock, state: null },
    ]);
    awareness.destroy();
  });

  it("encodes entries that y-protocols applies (large IDs, unicode, several entries)", () => {
    const update = encodeAwarenessEntries([
      { clientId: 4_294_967_295, clock: 300, state: { user: { name: "Zoë 🚀" } } },
      { clientId: 12, clock: 1, state: { cursor: null } },
    ]);
    const receiver = new Awareness(new Y.Doc());
    receiver.setLocalState(null);

    applyAwarenessUpdate(receiver, update, "test");

    expect(receiver.getStates().get(4_294_967_295)).toEqual({ user: { name: "Zoë 🚀" } });
    expect(receiver.meta.get(4_294_967_295)!.clock).toBe(300);
    expect(receiver.getStates().get(12)).toEqual({ cursor: null });
    expect(decodeAwarenessUpdate(update)).toHaveLength(2);
    receiver.destroy();
  });

  it("rejects truncated, trailing, non-JSON and invalid UTF-8 input", () => {
    const valid = encodeAwarenessEntries([{ clientId: 1, clock: 1, state: { a: 1 } }]);

    expect(() => decodeAwarenessUpdate(valid.subarray(0, valid.length - 2))).toThrow(
      AwarenessDecodeError,
    );
    expect(() => decodeAwarenessUpdate(Uint8Array.from([...valid, 0]))).toThrow(
      AwarenessDecodeError,
    );
    // 1 entry, client 1, clock 1, string of 3 bytes "abc" (not JSON)
    expect(() => decodeAwarenessUpdate(Uint8Array.from([1, 1, 1, 3, 97, 98, 99]))).toThrow(
      AwarenessDecodeError,
    );
    // string of 2 bytes that are not valid UTF-8
    expect(() => decodeAwarenessUpdate(Uint8Array.from([1, 1, 1, 2, 0xc3, 0x28]))).toThrow(
      AwarenessDecodeError,
    );
    // entry count larger than the entries present
    expect(() => decodeAwarenessUpdate(Uint8Array.from([5]))).toThrow(AwarenessDecodeError);
  });
});
