import type { Request, Response } from "express";
import { sendError } from "../../lib/http-error.ts";
import userService from "./user.service.ts";
import type {
  CreateOperatorInput,
  UpdateProfileInput,
} from "./user.validation.ts";

const getMe = async (req: Request, res: Response): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }

  const user = await userService.getCurrentUserProfile(req.user.id);
  res.json({ user });
};

const updateMe = async (req: Request, res: Response): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }

  const user = await userService.updateCurrentUserProfile(
    req.user.id,
    req.body as UpdateProfileInput
  );
  res.json({ user });
};

const createOperator = async (req: Request, res: Response): Promise<void> => {
  const operator = await userService.createOperatorAccount(
    req.body as CreateOperatorInput,
    req.headers
  );
  res.status(201).json({ operator });
};

const listOperators = async (_req: Request, res: Response): Promise<void> => {
  const operators = await userService.listOperators();
  res.json({ data: operators });
};

export default {
  getMe,
  updateMe,
  createOperator,
  listOperators,
};
