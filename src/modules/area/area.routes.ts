import { Router } from "express";
import { requireRole } from "../../middleware/require-role.ts";
import { validateRequest } from "../../middleware/validate.ts";
import { verifyJwt } from "../../middleware/verify-jwt.ts";
import areaController from "./area.controller.ts";
import { createAreaSchema, updateAreaSchema } from "./area.validation.ts";

export const publicAreaRouter = Router();
publicAreaRouter.get("/public", areaController.listPublic);

export const adminAreaRouter = Router();
adminAreaRouter.use(verifyJwt, requireRole("ADMIN"));
adminAreaRouter.get("/", areaController.listAdmin);
adminAreaRouter.get("/:id", areaController.getAdmin);
adminAreaRouter.post(
  "/",
  validateRequest(createAreaSchema),
  areaController.create
);
adminAreaRouter.patch(
  "/:id",
  validateRequest(updateAreaSchema),
  areaController.update
);
adminAreaRouter.delete("/:id", areaController.remove);
