import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireRole } from "../../middleware/require-role.ts";
import { validateRequest } from "../../middleware/validate.ts";
import { verifyJwt } from "../../middleware/verify-jwt.ts";
import paymentController from "./payment.controller.ts";
import { initiatePaymentSchema } from "./payment.validation.ts";

const sslcommerzCallbackLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    error: {
      code: "RATE_LIMITED",
      message: "Too many gateway callback requests.",
    },
  },
});

export const paymentRouter = Router();

// Public SSLCommerz redirect callbacks & IPN webhook (server-side verified, never trusts payload)
paymentRouter.post(
  "/sslcommerz/success",
  sslcommerzCallbackLimiter,
  paymentController.handleSuccessCallback
);
paymentRouter.post(
  "/sslcommerz/fail",
  sslcommerzCallbackLimiter,
  paymentController.handleFailCallback
);
paymentRouter.post(
  "/sslcommerz/cancel",
  sslcommerzCallbackLimiter,
  paymentController.handleCancelCallback
);
paymentRouter.post(
  "/sslcommerz/ipn",
  sslcommerzCallbackLimiter,
  paymentController.handleIpn
);
paymentRouter.get("/sslcommerz/success", paymentController.handleGetCallbackRedirect);
paymentRouter.get("/sslcommerz/fail", paymentController.handleGetCallbackRedirect);
paymentRouter.get("/sslcommerz/cancel", paymentController.handleGetCallbackRedirect);

// Authenticated Customer endpoints
paymentRouter.post(
  "/initiate",
  verifyJwt,
  requireRole("CUSTOMER"),
  validateRequest(initiatePaymentSchema),
  paymentController.initiate
);
paymentRouter.post(
  "/:tranId/verify",
  verifyJwt,
  requireRole("CUSTOMER"),
  paymentController.verifyMine
);
paymentRouter.get(
  "/my",
  verifyJwt,
  requireRole("CUSTOMER"),
  paymentController.listMyPayments
);
paymentRouter.get(
  "/my/:id",
  verifyJwt,
  requireRole("CUSTOMER"),
  paymentController.getMyPayment
);

// Authenticated Admin endpoints
export const adminPaymentRouter = Router();

adminPaymentRouter.use(verifyJwt, requireRole("ADMIN"));
adminPaymentRouter.get("/revenue-summary", paymentController.getRevenueSummary);
adminPaymentRouter.get("/", paymentController.listAdminPayments);
adminPaymentRouter.get("/:id", paymentController.getAdminPayment);
