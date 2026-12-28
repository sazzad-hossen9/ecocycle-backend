import type { Request, Response } from "express";
import { sendError } from "../../lib/http-error.ts";
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parsePositiveInt,
} from "../../lib/pagination.ts";
import userService from "./user.service.ts";
import type {
  CreateOperatorInput,
  UpdateOperatorInput,
  UpdateProfileInput,
} from "./user.validation.ts";

const ALLOWED_OPERATOR_SORTS = new Set([
  "name",
  "email",
  "createdAt",
  "updatedAt",
]);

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

const listOperators = async (req: Request, res: Response): Promise<void> => {
  const page = parsePositiveInt(req.query.page, 1);
  const pageSize = parsePositiveInt(
    req.query.pageSize,
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE
  );
  if (page === null || pageSize === null) {
    sendError(
      res,
      400,
      "VALIDATION_ERROR",
      `page must be >= 1 and pageSize must be between 1 and ${MAX_PAGE_SIZE}.`
    );
    return;
  }

  const sortByRaw =
    typeof req.query.sortBy === "string" ? req.query.sortBy : "createdAt";
  const sortBy = ALLOWED_OPERATOR_SORTS.has(sortByRaw)
    ? sortByRaw
    : "createdAt";
  const sortOrder = req.query.sortOrder === "asc" ? 1 : -1;

  let isActive: boolean | undefined;
  if (req.query.isActive === "true") isActive = true;
  if (req.query.isActive === "false") isActive = false;

  const search =
    typeof req.query.search === "string" && req.query.search.trim().length > 0
      ? req.query.search.trim()
      : undefined;

  const result = await userService.listOperators({
    page,
    pageSize,
    search,
    isActive,
    sortBy,
    sortOrder,
  });
  res.json(result);
};

const getOperator = async (req: Request, res: Response): Promise<void> => {
  const details = await userService.getOperatorDetails(
    String(req.params.id ?? "")
  );
  res.json(details);
};

const getOperatorStats = async (req: Request, res: Response): Promise<void> => {
  const stats = await userService.getOperatorStats(String(req.params.id ?? ""));
  res.json({ stats });
};

const updateOperator = async (req: Request, res: Response): Promise<void> => {
  const operator = await userService.updateOperator(
    String(req.params.id ?? ""),
    req.body as UpdateOperatorInput
  );
  res.json({ operator });
};

const deleteOperator = async (req: Request, res: Response): Promise<void> => {
  await userService.deleteOperator(String(req.params.id ?? ""));
  res.json({ deleted: true });
};

export default {
  getMe,
  updateMe,
  createOperator,
  listOperators,
  getOperator,
  getOperatorStats,
  updateOperator,
  deleteOperator,
};
