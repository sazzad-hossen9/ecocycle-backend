import { Router } from "express";
import { requireRole } from "../../middleware/require-role.ts";
import { verifyJwt } from "../../middleware/verify-jwt.ts";
import analyticsController from "./analytics.controller.ts";

export const adminAnalyticsRouter = Router();

adminAnalyticsRouter.use(verifyJwt, requireRole("ADMIN"));
adminAnalyticsRouter.get("/overview", analyticsController.getAdminOverview);
