import { Router } from "express";
import { requireRole } from "../../middleware/require-role.ts";
import { validateRequest } from "../../middleware/validate.ts";
import { verifyJwt } from "../../middleware/verify-jwt.ts";
import userController from "./user.controller.ts";
import {
  createOperatorSchema,
  updateOperatorSchema,
  updateProfileSchema,
} from "./user.validation.ts";

export const userRouter = Router();

userRouter.get("/me", verifyJwt, userController.getMe);
userRouter.patch(
  "/me",
  verifyJwt,
  validateRequest(updateProfileSchema),
  userController.updateMe
);

export const adminOperatorRouter = Router();

adminOperatorRouter.use(verifyJwt, requireRole("ADMIN"));
adminOperatorRouter.get("/", userController.listOperators);
adminOperatorRouter.get("/:id/stats", userController.getOperatorStats);
adminOperatorRouter.get("/:id", userController.getOperator);
adminOperatorRouter.post(
  "/",
  validateRequest(createOperatorSchema),
  userController.createOperator
);
adminOperatorRouter.patch(
  "/:id",
  validateRequest(updateOperatorSchema),
  userController.updateOperator
);
adminOperatorRouter.delete("/:id", userController.deleteOperator);
