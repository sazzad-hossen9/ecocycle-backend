import type { Request, Response } from "express";
import { env } from "../../config/env.ts";
import { sendError } from "../../lib/http-error.ts";
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parsePositiveInt,
} from "../../lib/pagination.ts";
import paymentService from "./payment.service.ts";
import {
  listAdminPaymentsQuerySchema,
  listCustomerPaymentsQuerySchema,
  type InitiatePaymentInput,
} from "./payment.validation.ts";

function buildResultRedirectUrl(tranId: string): string {
  const base = env.CLIENT_URL.replace(/\/+$/, "");
  const qs = new URLSearchParams();
  if (tranId) qs.set("tranId", tranId);
  return `${base}/dashboard/payments/result${qs.toString() ? `?${qs.toString()}` : ""}`;
}

function readStringField(body: unknown, key: string): string {
  if (typeof body !== "object" || body === null) return "";
  const val = (body as Record<string, unknown>)[key];
  return typeof val === "string" ? val.trim() : "";
}

const initiate = async (req: Request, res: Response): Promise<void> => {
  const customerId = req.user?.id;
  if (!customerId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const input = req.body as InitiatePaymentInput;
  const result = await paymentService.initiatePayment(
    customerId,
    input.requestId
  );
  res.status(result.ambiguous ? 202 : 201).json(result);
};

const verifyMine = async (req: Request, res: Response): Promise<void> => {
  const customerId = req.user?.id;
  if (!customerId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const tranId = typeof req.params.tranId === "string" ? req.params.tranId : "";
  const result = await paymentService.verifyForCustomer(tranId, customerId);
  res.json(result);
};

const listMyPayments = async (req: Request, res: Response): Promise<void> => {
  const customerId = req.user?.id;
  if (!customerId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }

  const parsedQuery = listCustomerPaymentsQuerySchema.safeParse(req.query);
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

  const result = await paymentService.listCustomerPayments({
    customerId,
    page,
    pageSize,
    search: parsedQuery.data.search || undefined,
    paymentStatus: parsedQuery.data.paymentStatus,
    gatewayMode: parsedQuery.data.gatewayMode,
    sortOrder: parsedQuery.data.sortOrder === "asc" ? 1 : -1,
  });
  res.json(result);
};

const getMyPayment = async (req: Request, res: Response): Promise<void> => {
  const customerId = req.user?.id;
  if (!customerId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const payment = await paymentService.getCustomerPaymentById(id, customerId);
  res.json({ payment });
};

// Public SSLCommerz browser redirect callbacks (NEVER mark PAID without server-side validation)
const handleSuccessCallback = async (
  req: Request,
  res: Response
): Promise<void> => {
  const tranId = readStringField(req.body, "tran_id");
  const valId = readStringField(req.body, "val_id");
  await paymentService
    .verifyAndReconcile({
      tranId,
      valId: valId || null,
      sourceEvent: "SUCCESS_CALLBACK",
    })
    .catch(() => undefined);
  res.redirect(303, buildResultRedirectUrl(tranId));
};

const handleFailCallback = async (
  req: Request,
  res: Response
): Promise<void> => {
  const tranId = readStringField(req.body, "tran_id");
  // NEVER blindly mark FAILED on /fail; always query gateway first.
  await paymentService
    .verifyAndReconcile({
      tranId,
      sourceEvent: "FAIL_CALLBACK",
    })
    .catch(() => undefined);
  res.redirect(303, buildResultRedirectUrl(tranId));
};

const handleCancelCallback = async (
  req: Request,
  res: Response
): Promise<void> => {
  const tranId = readStringField(req.body, "tran_id");
  // NEVER blindly mark FAILED on /cancel; always query gateway first.
  await paymentService
    .verifyAndReconcile({
      tranId,
      sourceEvent: "CANCEL_CALLBACK",
    })
    .catch(() => undefined);
  res.redirect(303, buildResultRedirectUrl(tranId));
};

const handleIpn = async (req: Request, res: Response): Promise<void> => {
  const tranId = readStringField(req.body, "tran_id");
  const valId = readStringField(req.body, "val_id");
  if (!tranId) {
    res.status(400).json({ received: false });
    return;
  }
  await paymentService.verifyAndReconcile({
    tranId,
    valId: valId || null,
    sourceEvent: "IPN",
  });
  res.status(200).json({ received: true });
};

const handleGetCallbackRedirect = (_req: Request, res: Response): void => {
  res.redirect(303, `${env.CLIENT_URL.replace(/\/+$/, "")}/dashboard/payments`);
};

// --- Admin Payment Views ---

const listAdminPayments = async (
  req: Request,
  res: Response
): Promise<void> => {
  const parsedQuery = listAdminPaymentsQuerySchema.safeParse(req.query);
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

  const result = await paymentService.listAdminPayments({
    page,
    pageSize,
    search: parsedQuery.data.search || undefined,
    paymentStatus: parsedQuery.data.paymentStatus,
    gatewayMode: parsedQuery.data.gatewayMode,
    sortBy: parsedQuery.data.sortBy ?? "createdAt",
    sortOrder: parsedQuery.data.sortOrder === "asc" ? 1 : -1,
  });
  res.json(result);
};

const getAdminPayment = async (req: Request, res: Response): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const payment = await paymentService.getAdminPaymentById(id);
  res.json({ payment });
};

const getRevenueSummary = async (
  _req: Request,
  res: Response
): Promise<void> => {
  const summary = await paymentService.getAdminRevenueSummary();
  res.json({ summary });
};

export default {
  initiate,
  verifyMine,
  listMyPayments,
  getMyPayment,
  handleSuccessCallback,
  handleFailCallback,
  handleCancelCallback,
  handleIpn,
  handleGetCallbackRedirect,
  listAdminPayments,
  getAdminPayment,
  getRevenueSummary,
};
