import { Router, type Request, type Response } from "express";
import { getDatabaseStatus } from "../config/db.ts";
import { env, sslcommerzGatewayMode } from "../config/env.ts";
import { adminOperatorRouter, userRouter } from "../modules/user/user.routes.ts";
import { authStatusRouter } from "./auth-status.routes.ts";

const router = Router();

router.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    service: "ecocycle-backend",
    environment: env.NODE_ENV,
    database: getDatabaseStatus(),
    paymentGatewayMode: sslcommerzGatewayMode,
    timestamp: new Date().toISOString(),
  });
});

router.use("/auth", authStatusRouter);
router.use("/users", userRouter);
router.use("/admin/operators", adminOperatorRouter);

export default router;
