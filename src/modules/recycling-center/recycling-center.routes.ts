import { Router } from "express";
import { requireRole } from "../../middleware/require-role.ts";
import { validateRequest } from "../../middleware/validate.ts";
import { verifyJwt } from "../../middleware/verify-jwt.ts";
import recyclingCenterController from "./recycling-center.controller.ts";
import {
  createRecyclingCenterSchema,
  updateRecyclingCenterSchema,
} from "./recycling-center.validation.ts";

export const publicRecyclingCenterRouter = Router();
publicRecyclingCenterRouter.get("/public", recyclingCenterController.listPublic);

export const adminRecyclingCenterRouter = Router();
adminRecyclingCenterRouter.use(verifyJwt, requireRole("ADMIN"));
adminRecyclingCenterRouter.get("/", recyclingCenterController.listAdmin);
adminRecyclingCenterRouter.get("/:id", recyclingCenterController.getAdmin);
adminRecyclingCenterRouter.post(
  "/",
  validateRequest(createRecyclingCenterSchema),
  recyclingCenterController.create
);
adminRecyclingCenterRouter.patch(
  "/:id",
  validateRequest(updateRecyclingCenterSchema),
  recyclingCenterController.update
);
adminRecyclingCenterRouter.delete("/:id", recyclingCenterController.remove);
