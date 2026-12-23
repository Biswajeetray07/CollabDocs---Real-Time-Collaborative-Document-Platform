import { z } from "zod";
import { ResumeDesign, ResumePaperSize } from "../../generated/prisma/client.js";

export const resumeParamsSchema = z.object({
  workspaceId: z.string().uuid("Invalid workspace ID format"),
  documentId: z.string().uuid("Invalid document ID format"),
});

export type ResumeParamsInput = z.infer<typeof resumeParamsSchema>;

/** The frontend keeps to the same limits (frontend/src/features/resume/types.ts). */
export const RESUME_LIMITS = {
  fullName: 100,
  headline: 150,
  email: 254,
  phone: 40,
  city: 100,
  link: 200,
};
export const MAX_LINKS = 6;

const text = (max: number) => z.string().trim().max(max, `Use at most ${max} characters`);

/** What someone changed about the design; what is left out stays as the design has it. */
const resumeStyleSchema = z
  .object({
    accent: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i, "Invalid colour")
      .optional(),
    font: z.enum(["TIMES", "GEORGIA", "GARAMOND", "ARIAL", "SOURCE_SANS", "LATO"]).optional(),
    /** Of the text, in points; everything else grows with it. */
    size: z.number().min(8).max(13).multipleOf(0.5).optional(),
    spacing: z.enum(["TIGHT", "ROOMY"]).optional(),
    margins: z.enum(["NARROW", "MEDIUM", "WIDE"]).optional(),
  })
  .strict();

export type ResumeStyle = z.infer<typeof resumeStyleSchema>;

/**
 * Only what is sent changes, and "" removes it; links and the style are always sent as a whole.
 */
export const updateResumeSchema = z
  .object({
    fullName: text(RESUME_LIMITS.fullName).optional(),
    headline: text(RESUME_LIMITS.headline).optional(),
    email: z
      .union([z.literal(""), text(RESUME_LIMITS.email).email("Invalid email address")])
      .optional(),
    phone: text(RESUME_LIMITS.phone).optional(),
    city: text(RESUME_LIMITS.city).optional(),
    links: z
      .array(
        text(RESUME_LIMITS.link)
          .url("Invalid web address")
          .regex(/^https?:\/\//i, "A web address starts with https://"),
      )
      .max(MAX_LINKS, `A resume can have at most ${MAX_LINKS} links`)
      .optional(),
    design: z.nativeEnum(ResumeDesign).optional(),
    style: resumeStyleSchema.optional(),
    paperSize: z.nativeEnum(ResumePaperSize).optional(),
  })
  .strict()
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: "Nothing to change",
  });

export type UpdateResumeInput = z.infer<typeof updateResumeSchema>;
