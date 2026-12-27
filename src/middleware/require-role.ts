import type { NextFunction, Request, Response } from "express";
import { sendError } from "../lib/http-error.ts";
import type { Role } from "../lib/roles.ts";

/**
 * Enforces role-based authorization from the DB-verified req.user populated
 * by verifyJwt. Never inspects request body, query, or custom headers.
 */
export function requireRole(...allowed: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
      return;
    }

    if (!allowed.includes(req.user.role)) {
      sendError(
        res,
        403,
        "FORBIDDEN",
        "You do not have permission to perform this action."
      );
      return;
    }

    next();
  };
}
