import { z } from "zod";

/** Largest single Yjs update a client may send (one doc:update event). */
export const MAX_UPDATE_BYTES = 512 * 1024;

/** A Yjs state vector is a few bytes per editing client; this is far above any real one. */
export const MAX_STATE_VECTOR_BYTES = 64 * 1024;

/** One presence (awareness) update: a cursor, a selection and a user name are a few hundred bytes. */
export const MAX_AWARENESS_UPDATE_BYTES = 16 * 1024;

/**
 * Binary payload field. Socket.IO delivers client Uint8Array/ArrayBuffer data as a Node Buffer,
 * which is a Uint8Array.
 */
function binary(maxBytes: number, label: string) {
  return z
    .custom<Uint8Array>((value) => value instanceof Uint8Array, {
      message: `${label} must be binary data`,
    })
    .refine((value) => value.byteLength > 0, { message: `${label} cannot be empty` })
    .refine((value) => value.byteLength <= maxBytes, {
      message: `${label} cannot exceed ${maxBytes} bytes`,
    });
}

const documentId = z.string().uuid("Document ID must be a valid UUID");

export const docJoinPayloadSchema = z
  .object({
    documentId,
    /** The client's Y.encodeStateVector(doc), so the server sends only what it is missing. */
    stateVector: binary(MAX_STATE_VECTOR_BYTES, "State vector").optional(),
  })
  .strict();

export const docUpdatePayloadSchema = z
  .object({
    documentId,
    update: binary(MAX_UPDATE_BYTES, "Update"),
  })
  .strict();

export const docLeavePayloadSchema = z
  .object({
    documentId,
  })
  .strict();

export const awarenessUpdatePayloadSchema = z
  .object({
    documentId,
    /** y-protocols awareness update (encodeAwarenessUpdate) for this client's own presence. */
    update: binary(MAX_AWARENESS_UPDATE_BYTES, "Awareness update"),
  })
  .strict();

export type DocJoinPayload = z.infer<typeof docJoinPayloadSchema>;
export type AwarenessUpdatePayload = z.infer<typeof awarenessUpdatePayloadSchema>;
export type DocUpdatePayload = z.infer<typeof docUpdatePayloadSchema>;
export type DocLeavePayload = z.infer<typeof docLeavePayloadSchema>;
