import { Router } from "express";
import { requireRole } from "../../middleware/require-role.ts";
import { validateRequest } from "../../middleware/validate.ts";
import { verifyJwt } from "../../middleware/verify-jwt.ts";
import requestController from "./collection-request.controller.ts";
import {
  adminApproveRequestSchema,
  adminCancelRequestSchema,
  adminReassignRequestSchema,
  adminRejectRequestSchema,
  cancelRequestSchema,
  createRequestSchema,
} from "./collection-request.validation.ts";

export const requestRouter = Router();

requestRouter.use(verifyJwt, requireRole("CUSTOMER"));
requestRouter.post(
  "/",
  validateRequest(createRequestSchema),
  requestController.createRequest
);
requestRouter.get("/my", requestController.listMyRequests);
requestRouter.get("/my/:id", requestController.getMyRequest);
requestRouter.patch(
  "/my/:id/cancel",
  validateRequest(cancelRequestSchema),
  requestController.cancelMyRequest
);

export const customerRouter = Router();

customerRouter.use(verifyJwt, requireRole("CUSTOMER"));
customerRouter.get("/overview", requestController.getOverview);

// Phase 5 — Admin Request Management (no DELETE route per Option A audit policy)
export const adminRequestRouter = Router();

adminRequestRouter.use(verifyJwt, requireRole("ADMIN"));
adminRequestRouter.get("/", requestController.listAdminRequests);
adminRequestRouter.get("/:id", requestController.getAdminRequest);
adminRequestRouter.patch(
  "/:id/approve",
  validateRequest(adminApproveRequestSchema),
  requestController.approveRequest
);
adminRequestRouter.patch(
  "/:id/reject",
  validateRequest(adminRejectRequestSchema),
  requestController.rejectRequest
);
adminRequestRouter.patch(
  "/:id/reassign",
  validateRequest(adminReassignRequestSchema),
  requestController.reassignRequest
);
adminRequestRouter.patch(
  "/:id/cancel",
  validateRequest(adminCancelRequestSchema),
  requestController.cancelAdminRequest
);
