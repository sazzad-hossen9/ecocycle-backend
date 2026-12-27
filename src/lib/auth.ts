import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { APIError, betterAuth } from "better-auth";
import { admin } from "better-auth/plugins/admin";
import { jwt } from "better-auth/plugins/jwt";
import type { Db, MongoClient } from "mongodb";
import {
  env,
  isGoogleOAuthConfigured,
  trustedOrigins,
} from "../config/env.ts";
import { ac, roles } from "./permissions.ts";
import { isRole } from "./roles.ts";

/**
 * Builds the Better Auth instance after Mongoose has connected, reusing the
 * exact same native MongoDB Db and MongoClient connection pool.
 */
function createBetterAuth(db: Db, client: MongoClient) {
  const isProd = env.NODE_ENV === "production";

  return betterAuth({
    appName: "EcoCycle",
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    database: mongodbAdapter(db, { client }),
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    ...(isGoogleOAuthConfigured && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? {
          socialProviders: {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
            },
          },
        }
      : {}),
    advanced: {
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: isProd ? "none" : "lax",
        secure: isProd,
      },
    },
    user: {
      // Do NOT redefine `role` here — the admin() plugin owns `user.role`.
      additionalFields: {
        phone: {
          type: "string",
          required: false,
          input: true,
        },
        isActive: {
          type: "boolean",
          required: true,
          defaultValue: true,
          input: false,
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user, ctx) => {
            const path = ctx?.path ?? "";
            const isAdminCreateEndpoint = path === "/admin/create-user";
            const isHttpRequest = Boolean(ctx?.request || ctx?.headers);
            const rawRole = (user as Record<string, unknown>).role;

            let assignedRole: "CUSTOMER" | "OPERATOR" | "ADMIN" = "CUSTOMER";

            if (isAdminCreateEndpoint && isRole(rawRole)) {
              if (!isHttpRequest) {
                // Trusted non-HTTP server call (e.g. CLI seed.ts only).
                assignedRole = rawRole;
              } else if (rawRole === "OPERATOR" || rawRole === "CUSTOMER") {
                // Over HTTP, even Admin can only provision OPERATOR or CUSTOMER.
                assignedRole = rawRole;
              } else {
                throw new APIError("FORBIDDEN", {
                  message: "Creating ADMIN accounts via HTTP is not permitted.",
                });
              }
            }

            // Public email registration, Google OAuth, and any other path
            // ALWAYS persist CUSTOMER and isActive: true.
            return {
              data: {
                ...user,
                role: assignedRole,
                isActive: true,
              },
            };
          },
        },
      },
    },
    plugins: [
      admin({
        ac,
        roles,
        defaultRole: "CUSTOMER",
        adminRoles: ["ADMIN"],
      }),
      jwt({
        jwt: {
          issuer: env.JWT_ISSUER,
          audience: env.JWT_AUDIENCE,
          expirationTime: "15m",
          definePayload: ({ user }) => ({
            id: user.id,
            email: user.email,
            role: (user as { role?: unknown }).role,
          }),
        },
        jwks: {
          // Serves public keys at GET /api/auth/jwks (default jwksPath: "/jwks").
          jwksPath: "/jwks",
          keyPairConfig: {
            alg: "RS256",
            modulusLength: 2048,
          },
          rotationInterval: 60 * 60 * 24 * 30,
          gracePeriod: 60 * 60 * 24 * 7,
        },
      }),
    ],
  });
}

export type EcoCycleAuth = ReturnType<typeof createBetterAuth>;

let authInstance: EcoCycleAuth | null = null;

export function initAuth(db: Db, client: MongoClient): EcoCycleAuth {
  if (!authInstance) {
    authInstance = createBetterAuth(db, client);
  }
  return authInstance;
}

export function getAuth(): EcoCycleAuth {
  if (!authInstance) {
    throw new Error(
      "Better Auth has not been initialized. Call connectToDatabase() and initAuth() first."
    );
  }
  return authInstance;
}
