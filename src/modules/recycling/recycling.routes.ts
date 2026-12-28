import { Router } from "express";
import { requireRole } from "../../middleware/require-role.ts";
import { validateRequest } from "../../middleware/validate.ts";
import { verifyJwt } from "../../middleware/verify-jwt.ts";
import recyclingController from "./recycling.controller.ts";
import {
  adminZeroFeeResolutionSchema,
  operatorCollectSchema,
  operatorScheduleSchema,
  upsertRecyclingItemSchema,
} from "./recycling.validation.ts";

export const operatorRouter = Router();

operatorRouter.use(verifyJwt, requireRole("OPERATOR"));
operatorRouter.get("/overview", recyclingController.getOverview);
operatorRouter.get("/requests", recyclingController.listAssignedRequests);
operatorRouter.get("/requests/:id", recyclingController.getAssignedRequest);
operatorRouter.patch(
  "/requests/:id/schedule",
  validateRequest(operatorScheduleSchema),
  recyclingController.scheduleRequest
);
operatorRouter.patch(
  "/requests/:id/collect",
  validateRequest(operatorCollectSchema),
  recyclingController.collectRequest
);
operatorRouter.get("/recycling", recyclingController.listRecyclingQueue);
operatorRouter.put(
  "/recycling/:requestId/items/:categoryId",
  validateRequest(upsertRecyclingItemSchema),
  recyclingController.upsertRecyclingItem
);
operatorRouter.post(
  "/recycling/:requestId/complete",
  recyclingController.completeRequest
);

export const adminZeroFeeRouter = Router();

adminZeroFeeRouter.use(verifyJwt, requireRole("ADMIN"));
adminZeroFeeRouter.patch(
  "/:id/zero-fee-resolution",
  validateRequest(adminZeroFeeResolutionSchema),
  recyclingController.resolveZeroFee
);
