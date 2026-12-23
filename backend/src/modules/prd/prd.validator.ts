import { z } from "zod";

export const prdParamsSchema = z.object({
  workspaceId: z.string().uuid("Invalid workspace ID format"),
  documentId: z.string().uuid("Invalid document ID format"),
});

export type PrdParamsInput = z.infer<typeof prdParamsSchema>;

/** Only what is sent changes; null clears it. */
export const updatePrdSchema = z
  .object({
    ownerId: z.string().uuid("Owner ID must be a valid UUID").nullable().optional(),
    targetDate: z.iso.date("Target date must be a date (YYYY-MM-DD)").nullable().optional(),
  })
  .strict()
  .refine((input) => input.ownerId !== undefined || input.targetDate !== undefined, {
    message: "Nothing to change",
  });

export type UpdatePrdInput = z.infer<typeof updatePrdSchema>;
