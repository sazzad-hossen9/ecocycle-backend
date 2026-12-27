import { Router, type Request, type Response } from "express";
import { isGoogleOAuthConfigured } from "../config/env.ts";
import { requireRole } from "../middleware/require-role.ts";
import { verifyJwt } from "../middleware/verify-jwt.ts";

export const authStatusRouter = Router();

// Public provider discovery so the login/register UI knows whether Google OAuth
// credentials are configured in the backend environment.
authStatusRouter.get("/providers", (_req: Request, res: Response) => {
  res.json({
    emailPassword: true,
    google: isGoogleOAuthConfigured,
  });
});

// Protected route examples for JWT verification and RBAC enforcement.
authStatusRouter.get("/me", verifyJwt, (req: Request, res: Response) => {
  res.json({ user: req.user });
});

authStatusRouter.get(
  "/customer-check",
  verifyJwt,
  requireRole("CUSTOMER"),
  (req: Request, res: Response) => {
    res.json({
      ok: true,
      scope: "CUSTOMER",
      userId: req.user?.id,
      role: req.user?.role,
    });
  }
);

authStatusRouter.get(
  "/operator-check",
  verifyJwt,
  requireRole("OPERATOR"),
  (req: Request, res: Response) => {
    res.json({
      ok: true,
      scope: "OPERATOR",
      userId: req.user?.id,
      role: req.user?.role,
    });
  }
);

authStatusRouter.get(
  "/admin-check",
  verifyJwt,
  requireRole("ADMIN"),
  (req: Request, res: Response) => {
    res.json({
      ok: true,
      scope: "ADMIN",
      userId: req.user?.id,
      role: req.user?.role,
    });
  }
);
