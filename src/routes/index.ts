import { Router, type Request, type Response } from "express";
import { getDatabaseStatus } from "../config/db.ts";
import { env } from "../config/env.ts";
import {
  adminAreaRouter,
  publicAreaRouter,
} from "../modules/area/area.routes.ts";
import {
  adminCategoryRouter,
  publicCategoryRouter,
} from "../modules/category/category.routes.ts";
import { chatRouter } from "../modules/chat/chat.routes.ts";
import {
  adminRequestRouter,
  customerRouter,
  requestRouter,
} from "../modules/collection-request/collection-request.routes.ts";
import {
  adminPaymentRouter,
  paymentRouter,
} from "../modules/payment/payment.routes.ts";
import { adminAnalyticsRouter } from "../modules/analytics/analytics.routes.ts";
import { notificationRouter } from "../modules/notification/notification.routes.ts";
import {
  adminZeroFeeRouter,
  operatorRouter,
} from "../modules/recycling/recycling.routes.ts";
import {
  adminRecyclingCenterRouter,
  publicRecyclingCenterRouter,
} from "../modules/recycling-center/recycling-center.routes.ts";
import { uploadRouter } from "../modules/upload/upload.routes.ts";
import { adminOperatorRouter, userRouter } from "../modules/user/user.routes.ts";
import { authStatusRouter } from "./auth-status.routes.ts";

const router = Router();

router.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    service: "ecocycle-backend",
    environment: env.NODE_ENV,
    database: getDatabaseStatus(),
    timestamp: new Date().toISOString(),
  });
});

// Phase 1 Auth & User
router.use("/auth", authStatusRouter);
router.use("/users", userRouter);

// Phase 2 Public Catalog & Authenticated Uploads
router.use("/categories", publicCategoryRouter);
router.use("/areas", publicAreaRouter);
router.use("/recycling-centers", publicRecyclingCenterRouter);
router.use("/uploads", uploadRouter);
router.use("/ai", chatRouter);

// Phase 2 Admin Master Data CRUD & Phase 5 Admin Requests
router.use("/admin/categories", adminCategoryRouter);
router.use("/admin/areas", adminAreaRouter);
router.use("/admin/recycling-centers", adminRecyclingCenterRouter);
router.use("/admin/operators", adminOperatorRouter);
router.use("/admin/requests", adminRequestRouter);

// Phase 4 Customer Requests & Overview
router.use("/requests", requestRouter);
router.use("/customer", customerRouter);

// Phase 6 Operator Workflows & Admin One-Time Zero-Fee Resolution
router.use("/operator", operatorRouter);
router.use("/admin/requests", adminZeroFeeRouter);

// Phase 7 SSLCommerz Payments & Admin Revenue Views
router.use("/payments", paymentRouter);
router.use("/admin/payments", adminPaymentRouter);

// Phase 8 In-App Notifications & Admin Challenge 3 Analytics
router.use("/notifications", notificationRouter);
router.use("/admin/analytics", adminAnalyticsRouter);

export default router;
