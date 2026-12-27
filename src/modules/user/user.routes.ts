import { Router } from "express";
import { requireRole } from "../../middleware/require-role.ts";
import { validateRequest } from "../../middleware/validate.ts";
import { verifyJwt } from "../../middleware/verify-jwt.ts";
import userController from "./user.controller.ts";
import {
  createOperatorSchema,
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

// Phase 1 trusted Operator creation & listing (full Operator CRUD comes in Phase 2).
adminOperatorRouter.use(verifyJwt, requireRole("ADMIN"));
adminOperatorRouter.get("/", userController.listOperators);
adminOperatorRouter.post(
  "/",
  validateRequest(createOperatorSchema),
  userController.createOperator
);
