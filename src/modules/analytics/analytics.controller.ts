import type { Request, Response } from "express";
import { sendError } from "../../lib/http-error.ts";
import analyticsService from "./analytics.service.ts";
import { analyticsQuerySchema } from "./analytics.validation.ts";

const getAdminOverview = async (req: Request, res: Response): Promise<void> => {
  const parsed = analyticsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    sendError(res, 400, "VALIDATION_ERROR", "months must be 6 or 12.");
    return;
  }
  const months = parsed.data.months === "12" ? 12 : 6;
  const overview = await analyticsService.getAdminOverview(months);
  res.json({ overview });
};

export default {
  getAdminOverview,
};
