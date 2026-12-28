import type { Request, Response } from "express";
import { sendError } from "../../lib/http-error.ts";
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parsePositiveInt,
} from "../../lib/pagination.ts";
import recyclingService from "./recycling.service.ts";
import {
  operatorListRecyclingQuerySchema,
  operatorListRequestsQuerySchema,
  type AdminZeroFeeResolutionInput,
  type OperatorCollectInput,
  type OperatorScheduleInput,
  type UpsertRecyclingItemInput,
} from "./recycling.validation.ts";

const getOverview = async (req: Request, res: Response): Promise<void> => {
  const operatorId = req.user?.id;
  if (!operatorId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const overview = await recyclingService.getOperatorOverview(operatorId);
  res.json({ overview });
};

const listAssignedRequests = async (
  req: Request,
  res: Response
): Promise<void> => {
  const operatorId = req.user?.id;
  if (!operatorId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }

  const parsedQuery = operatorListRequestsQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    sendError(res, 400, "VALIDATION_ERROR", "Invalid query parameters.");
    return;
  }

  const page = parsePositiveInt(parsedQuery.data.page, 1);
  const pageSize = parsePositiveInt(
    parsedQuery.data.pageSize,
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

  const result = await recyclingService.listAssignedRequests({
    operatorId,
    page,
    pageSize,
    search: parsedQuery.data.search || undefined,
    requestStatus: parsedQuery.data.requestStatus,
    paymentStatus: parsedQuery.data.paymentStatus,
    sortBy: parsedQuery.data.sortBy ?? "preferredPickupDate",
    sortOrder: parsedQuery.data.sortOrder === "desc" ? -1 : 1,
  });

  res.json(result);
};

const getAssignedRequest = async (
  req: Request,
  res: Response
): Promise<void> => {
  const operatorId = req.user?.id;
  if (!operatorId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const request = await recyclingService.getAssignedRequestDetails(
    id,
    operatorId
  );
  res.json({ request });
};

const scheduleRequest = async (req: Request, res: Response): Promise<void> => {
  const operatorId = req.user?.id;
  if (!operatorId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const request = await recyclingService.scheduleOrReschedule(
    id,
    operatorId,
    req.body as OperatorScheduleInput
  );
  res.json({ request });
};

const collectRequest = async (req: Request, res: Response): Promise<void> => {
  const operatorId = req.user?.id;
  if (!operatorId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const request = await recyclingService.recordCollection(
    id,
    operatorId,
    req.body as OperatorCollectInput
  );
  res.json({ request });
};

const listRecyclingQueue = async (
  req: Request,
  res: Response
): Promise<void> => {
  const operatorId = req.user?.id;
  if (!operatorId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const parsedQuery = operatorListRecyclingQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    sendError(res, 400, "VALIDATION_ERROR", "Invalid query parameters.");
    return;
  }

  const page = parsePositiveInt(parsedQuery.data.page, 1);
  const pageSize = parsePositiveInt(
    parsedQuery.data.pageSize,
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

  const result = await recyclingService.listRecyclingQueue({
    operatorId,
    page,
    pageSize,
    search: parsedQuery.data.search || undefined,
    queueFilter: parsedQuery.data.queueFilter ?? "ALL",
  });
  res.json(result);
};

const upsertRecyclingItem = async (
  req: Request,
  res: Response
): Promise<void> => {
  const operatorId = req.user?.id;
  if (!operatorId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const requestId =
    typeof req.params.requestId === "string" ? req.params.requestId : "";
  const categoryId =
    typeof req.params.categoryId === "string" ? req.params.categoryId : "";
  const request = await recyclingService.upsertRecyclingItem(
    requestId,
    categoryId,
    operatorId,
    req.body as UpsertRecyclingItemInput
  );
  res.json({ request });
};

const completeRequest = async (req: Request, res: Response): Promise<void> => {
  const operatorId = req.user?.id;
  if (!operatorId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const requestId =
    typeof req.params.requestId === "string" ? req.params.requestId : "";
  const request = await recyclingService.completeRequest(requestId, operatorId);
  res.json({ request });
};

const resolveZeroFee = async (req: Request, res: Response): Promise<void> => {
  const adminId = req.user?.id;
  if (!adminId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const request = await recyclingService.resolveZeroFee(
    id,
    adminId,
    req.body as AdminZeroFeeResolutionInput
  );
  res.json({ request });
};

export default {
  getOverview,
  listAssignedRequests,
  getAssignedRequest,
  scheduleRequest,
  collectRequest,
  listRecyclingQueue,
  upsertRecyclingItem,
  completeRequest,
  resolveZeroFee,
};
