import "dotenv/config";
import { z } from "zod";

const isValidHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
};

const isValidMongoHost = (value: string): boolean =>
  /^[a-zA-Z0-9.-]+$/.test(value) &&
  !value.includes("..") &&
  !value.startsWith(".") &&
  !value.endsWith(".");

const isValidMongoDbName = (value: string): boolean =>
  !/[/\\."$*<>:|?\s\0]/.test(value);

const optionalNonEmptyString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().min(1).optional()
);

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    CLIENT_URL: z
      .string()
      .trim()
      .min(1, "CLIENT_URL is required")
      .refine(isValidHttpUrl, "CLIENT_URL must be a valid http/https URL")
      .default("http://localhost:3000"),
    SERVER_HOST_URL: z
      .string()
      .trim()
      .min(1, "SERVER_HOST_URL is required")
      .refine(isValidHttpUrl, "SERVER_HOST_URL must be a valid http/https URL")
      .default("http://localhost:5000"),
    MONGODB_HOST: z
      .string()
      .trim()
      .min(1, "MONGODB_HOST is required")
      .refine(
        isValidMongoHost,
        "MONGODB_HOST must be a bare hostname (no protocol, path, or credentials)"
      )
      .default("cluster0.eivcuwr.mongodb.net"),
    MONGODB_DB_NAME: z
      .string()
      .trim()
      .min(1, "MONGODB_DB_NAME is required")
      .refine(
        isValidMongoDbName,
        "MONGODB_DB_NAME contains invalid database name characters"
      )
      .default("ecocycle_dev"),
    MONGODB_USERNAME: z
      .string()
      .trim()
      .min(1, "MONGODB_USERNAME is required"),
    MONGODB_PASSWORD: z
      .string()
      .refine(
        (value) => value.length > 0 && value.trim().length > 0,
        "MONGODB_PASSWORD is required"
      ),
    SSLCOMMERZ_MODE: z.enum(["sandbox", "live"]).default("sandbox"),
    SSLCOMMERZ_STORE_ID: z
      .string()
      .trim()
      .min(1, "SSLCOMMERZ_STORE_ID is required for the selected mode"),
    SSLCOMMERZ_STORE_PASSWORD: z
      .string()
      .trim()
      .min(1, "SSLCOMMERZ_STORE_PASSWORD is required for the selected mode"),
    BETTER_AUTH_SECRET: z
      .string()
      .trim()
      .min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
    BETTER_AUTH_URL: z
      .string()
      .trim()
      .min(1, "BETTER_AUTH_URL is required")
      .refine(isValidHttpUrl, "BETTER_AUTH_URL must be a valid http/https URL")
      .default("http://localhost:5000"),
    BETTER_AUTH_TRUSTED_ORIGINS: z
      .string()
      .trim()
      .default("http://localhost:3000"),
    JWT_ISSUER: z
      .string()
      .trim()
      .refine(isValidHttpUrl, "JWT_ISSUER must be a valid http/https URL")
      .default("http://localhost:5000"),
    JWT_AUDIENCE: z
      .string()
      .trim()
      .refine(isValidHttpUrl, "JWT_AUDIENCE must be a valid http/https URL")
      .default("http://localhost:3000"),
    GOOGLE_CLIENT_ID: optionalNonEmptyString,
    GOOGLE_CLIENT_SECRET: optionalNonEmptyString,
    CLOUDINARY_CLOUD_NAME: optionalNonEmptyString,
    CLOUDINARY_API_KEY: optionalNonEmptyString,
    CLOUDINARY_API_SECRET: optionalNonEmptyString,
    GEMINI_API_KEY: optionalNonEmptyString,
    GEMINI_AI_MODEL: optionalNonEmptyString,
  })
  .superRefine((data, ctx) => {
    if (Boolean(data.GEMINI_API_KEY) !== Boolean(data.GEMINI_AI_MODEL)) {
      ctx.addIssue({
        code: "custom",
        path: ["GEMINI_API_KEY"],
        message:
          "GEMINI_API_KEY and GEMINI_AI_MODEL must both be set or both be empty",
      });
    }

    const cloudinarySetCount = [
      data.CLOUDINARY_CLOUD_NAME,
      data.CLOUDINARY_API_KEY,
      data.CLOUDINARY_API_SECRET,
    ].filter(Boolean).length;
    if (cloudinarySetCount > 0 && cloudinarySetCount < 3) {
      ctx.addIssue({
        code: "custom",
        path: ["CLOUDINARY_CLOUD_NAME"],
        message:
          "CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET must all be set or all be empty",
      });
    }

    if (Boolean(data.GOOGLE_CLIENT_ID) !== Boolean(data.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: ["GOOGLE_CLIENT_ID"],
        message:
          "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must both be set or both be empty",
      });
    }

    const trustedOrigins = data.BETTER_AUTH_TRUSTED_ORIGINS.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean);
    if (trustedOrigins.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["BETTER_AUTH_TRUSTED_ORIGINS"],
        message: "At least one trusted origin is required",
      });
    }
    for (const origin of trustedOrigins) {
      if (!isValidHttpUrl(origin)) {
        ctx.addIssue({
          code: "custom",
          path: ["BETTER_AUTH_TRUSTED_ORIGINS"],
          message: "All trusted origins must be valid http/https URLs",
        });
        break;
      }
    }

    if (data.NODE_ENV === "production" && data.SSLCOMMERZ_MODE === "live") {
      if (!data.SERVER_HOST_URL.startsWith("https://")) {
        ctx.addIssue({
          code: "custom",
          path: ["SERVER_HOST_URL"],
          message: "SERVER_HOST_URL must use https:// in production live mode",
        });
      }
      if (!data.CLIENT_URL.startsWith("https://")) {
        ctx.addIssue({
          code: "custom",
          path: ["CLIENT_URL"],
          message: "CLIENT_URL must use https:// in production live mode",
        });
      }
      if (!data.BETTER_AUTH_URL.startsWith("https://")) {
        ctx.addIssue({
          code: "custom",
          path: ["BETTER_AUTH_URL"],
          message: "BETTER_AUTH_URL must use https:// in production live mode",
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map(
    (issue) => `  - ${issue.path.join(".") || "env"}: ${issue.message}`
  );
  // Log variable names and validation messages only; never log secret values.
  console.error(
    `Invalid backend environment configuration:\n${issues.join("\n")}`
  );
  process.exit(1);
}

export const env: Env = parsed.data;
export const sslcommerzGatewayMode: "SANDBOX" | "LIVE" =
  env.SSLCOMMERZ_MODE === "live" ? "LIVE" : "SANDBOX";
export const trustedOrigins: string[] = env.BETTER_AUTH_TRUSTED_ORIGINS.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
export const isGoogleOAuthConfigured: boolean = Boolean(
  env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
);
export const isCloudinaryConfigured: boolean = Boolean(
  env.CLOUDINARY_CLOUD_NAME &&
    env.CLOUDINARY_API_KEY &&
    env.CLOUDINARY_API_SECRET
);
export const isGeminiConfigured: boolean = Boolean(
  env.GEMINI_API_KEY && env.GEMINI_AI_MODEL
);
