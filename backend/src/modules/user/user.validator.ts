import { z } from "zod";

/** PATCH /api/users/me. Same name rules as registration; email cannot be changed here. */
export const updateProfileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Name must be at least 2 characters long")
      .max(50, "Name cannot exceed 50 characters"),
  })
  .strict();

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
