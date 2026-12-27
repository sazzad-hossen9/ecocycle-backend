import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify, errors as joseErrors } from "jose";
import { env } from "../config/env.ts";
import { sendError } from "../lib/http-error.ts";
import { isRole } from "../lib/roles.ts";
import userRepository from "../modules/user/user.repository.ts";

const jwksUrl = new URL(
  `${env.BETTER_AUTH_URL.replace(/\/+$/, "")}/api/auth/jwks`
);

const JWKS = createRemoteJWKSet(jwksUrl);

function extractBearerToken(header: string | undefined): string | null {
  if (!header) {
    return null;
  }

  const [scheme, token, extra] = header.trim().split(/\s+/);
  if (!scheme || scheme.toLowerCase() !== "bearer" || !token || extra) {
    return null;
  }

  return token;
}

/**
 * Verifies the RS256 Bearer JWT using Better Auth's JWKS endpoint, validates
 * issuer, audience, expiration, and signature, then loads the persisted user
 * from MongoDB to check live role and isActive status on every request.
 */
export async function verifyJwt(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    sendError(
      res,
      401,
      "UNAUTHENTICATED",
      "A valid Bearer access token is required."
    );
    return;
  }

  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(token, JWKS, {
      algorithms: ["RS256"],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
    payload = verified.payload as Record<string, unknown>;
  } catch (error) {
    if (error instanceof joseErrors.JWTExpired) {
      sendError(res, 401, "TOKEN_EXPIRED", "Access token has expired.");
      return;
    }

    sendError(res, 401, "INVALID_TOKEN", "Access token is invalid.");
    return;
  }

  const userId =
    typeof payload.sub === "string"
      ? payload.sub
      : typeof payload.id === "string"
        ? payload.id
        : null;

  if (!userId) {
    sendError(
      res,
      401,
      "INVALID_TOKEN",
      "Access token does not identify a valid user."
    );
    return;
  }

  try {
    // Never trust role or active status from the JWT or client — check MongoDB.
    const user = await userRepository.findById(userId);
    if (!user) {
      sendError(res, 401, "UNAUTHENTICATED", "User account no longer exists.");
      return;
    }

    if (!user.isActive || user.banned === true) {
      sendError(res, 403, "ACCOUNT_DISABLED", "This account is disabled.");
      return;
    }

    if (!isRole(user.role)) {
      sendError(res, 403, "INVALID_ROLE", "Account role is invalid.");
      return;
    }

    req.user = {
      id: user._id.toHexString(),
      name: user.name,
      email: user.email,
      phone: user.phone ?? null,
      image: user.image ?? null,
      role: user.role,
      isActive: user.isActive,
    };
    req.jwtPayload = payload;
    next();
  } catch (error) {
    next(error);
  }
}
