import type { Request, Response } from "express";
import { sendError } from "../../lib/http-error.ts";
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parsePositiveInt,
} from "../../lib/pagination.ts";
import requestService from "./collection-request.service.ts";
import {
  listAdminRequestsQuerySchema,
  listMyRequestsQuerySchema,
  type AdminApproveRequestInput,
  type AdminCancelRequestInput,
  type AdminReassignRequestInput,
  type AdminRejectRequestInput,
  type CancelRequestInput,
  type CreateRequestInput,
} from "./collection-request.validation.ts";

const createRequest = async (req: Request, res: Response): Promise<void> => {
  const customerId = req.user?.id;
  if (!customerId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }

  const input = req.body as CreateRequestInput;
  const created = await requestService.createCustomerRequest(customerId, input);
  res.status(201).json({ request: created });
};

const listMyRequests = async (req: Request, res: Response): Promise<void> => {
  const customerId = req.user?.id;
  if (!customerId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }

  const parsedQuery = listMyRequestsQuerySchema.safeParse(req.query);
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

  const result = await requestService.listMyRequests({
    customerId,
    page,
    pageSize,
    search: parsedQuery.data.search || undefined,
    requestStatus: parsedQuery.data.requestStatus,
    paymentStatus: parsedQuery.data.paymentStatus,
    sortBy: parsedQuery.data.sortBy ?? "createdAt",
    sortOrder: parsedQuery.data.sortOrder === "asc" ? 1 : -1,
  });

  res.json(result);
};

const getMyRequest = async (req: Request, res: Response): Promise<void> => {
  const customerId = req.user?.id;
  if (!customerId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id : "";
  const request = await requestService.getMyRequestDetails(id, customerId);
  res.json({ request });
};

const cancelMyRequest = async (req: Request, res: Response): Promise<void> => {
  const customerId = req.user?.id;
  if (!customerId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id : "";
  const input = req.body as CancelRequestInput;
  const request = await requestService.cancelMyRequest(id, customerId, input);
  res.json({ request });
};

const getOverview = async (req: Request, res: Response): Promise<void> => {
  const customerId = req.user?.id;
  if (!customerId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }

  const overview = await requestService.getCustomerOverview(customerId);
  res.json({ overview });
};

// --- Phase 5: Admin Request Management ---

const listAdminRequests = async (req: Request, res: Response): Promise<void> => {
  const parsedQuery = listAdminRequestsQuerySchema.safeParse(req.query);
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

  const result = await requestService.listAdminRequests({
    page,
    pageSize,
    search: parsedQuery.data.search || undefined,
    requestStatus: parsedQuery.data.requestStatus,
    paymentStatus: parsedQuery.data.paymentStatus,
    sortBy: parsedQuery.data.sortBy ?? "createdAt",
    sortOrder: parsedQuery.data.sortOrder === "asc" ? 1 : -1,
  });

  res.json(result);
};

const getAdminRequest = async (req: Request, res: Response): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const request = await requestService.getAdminRequestDetails(id);
  res.json({ request });
};

const approveRequest = async (req: Request, res: Response): Promise<void> => {
  const adminId = req.user?.id;
  if (!adminId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const request = await requestService.approveAndAssignRequest(
    id,
    adminId,
    req.body as AdminApproveRequestInput
  );
  res.json({ request });
};

const rejectRequest = async (req: Request, res: Response): Promise<void> => {
  const adminId = req.user?.id;
  if (!adminId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const request = await requestService.rejectRequest(
    id,
    adminId,
    req.body as AdminRejectRequestInput
  );
  res.json({ request });
};

const reassignRequest = async (req: Request, res: Response): Promise<void> => {
  const adminId = req.user?.id;
  if (!adminId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const request = await requestService.reassignOperator(
    id,
    adminId,
    req.body as AdminReassignRequestInput
  );
  res.json({ request });
};

const cancelAdminRequest = async (req: Request, res: Response): Promise<void> => {
  const adminId = req.user?.id;
  if (!adminId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const request = await requestService.cancelRequestByAdmin(
    id,
    adminId,
    req.body as AdminCancelRequestInput
  );
  res.json({ request });
};

export default {
  createRequest,
  listMyRequests,
  getMyRequest,
  cancelMyRequest,
  getOverview,
  listAdminRequests,
  getAdminRequest,
  approveRequest,
  rejectRequest,
  reassignRequest,
  cancelAdminRequest,
};
