import "dotenv/config";

import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),

  PORT: z.coerce.number().int().positive().default(5000),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

  JWT_ACCESS_SECRET: z
    .string()
    .min(32, "JWT_ACCESS_SECRET must be at least 32 characters long"),

  JWT_REFRESH_SECRET: z
    .string()
    .min(32, "JWT_REFRESH_SECRET must be at least 32 characters long"),

  JWT_RESET_SECRET: z
    .string()
    .min(32, "JWT_RESET_SECRET must be at least 32 characters long"),

  JWT_ACCESS_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_EXPIRES_IN: z.string().default("7d"),
  JWT_RESET_EXPIRES_IN: z.string().default("15m"),

  MAIL_HOST: z.string().min(1, "MAIL_HOST is required"),

  MAIL_PORT: z.coerce.number().int().positive(),

  MAIL_SECURE: z.enum(["true", "false"]).transform((value) => value === "true"),

  MAIL_USER: z.string().min(1, "MAIL_USER is required"),

  MAIL_PASS: z.string().min(1, "MAIL_PASS is required"),

  MAIL_FROM: z.string().email("MAIL_FROM must be a valid email address"),
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  console.error(" Invalid environment variables:");
  console.error(JSON.stringify(parsedEnv.error.format(), null, 2));
  process.exit(1);
}

export const env = parsedEnv.data;
