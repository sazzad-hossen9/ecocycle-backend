import { Router } from "express";
import { requireRole } from "../../middleware/require-role.ts";
import { validateRequest } from "../../middleware/validate.ts";
import { verifyJwt } from "../../middleware/verify-jwt.ts";
import categoryController from "./category.controller.ts";
import {
  createCategorySchema,
  updateCategorySchema,
} from "./category.validation.ts";

export const publicCategoryRouter = Router();
publicCategoryRouter.get("/public", categoryController.listPublic);
publicCategoryRouter.get("/public/:idOrSlug", categoryController.getPublic);

export const adminCategoryRouter = Router();
adminCategoryRouter.use(verifyJwt, requireRole("ADMIN"));
adminCategoryRouter.get("/", categoryController.listAdmin);
adminCategoryRouter.get("/:id", categoryController.getAdmin);
adminCategoryRouter.post(
  "/",
  validateRequest(createCategorySchema),
  categoryController.create
);
adminCategoryRouter.patch(
  "/:id",
  validateRequest(updateCategorySchema),
  categoryController.update
);
adminCategoryRouter.delete("/:id", categoryController.remove);
