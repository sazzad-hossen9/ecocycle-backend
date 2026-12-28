import { Types } from "mongoose";
import { z } from "zod";
import { GATEWAY_MODES, PAYMENT_DOC_STATUSES } from "./payment.model.ts";

export const initiatePaymentSchema = z
  .object({
    requestId: z
      .string()
      .trim()
      .refine((val) => Types.ObjectId.isValid(val), "Invalid requestId."),
  })
  .strict();

export const listCustomerPaymentsQuerySchema = z.object({
  page: z.string().optional(),
  pageSize: z.string().optional(),
  search: z.string().trim().max(80).optional(),
  paymentStatus: z.enum(PAYMENT_DOC_STATUSES).optional(),
  gatewayMode: z.enum(GATEWAY_MODES).optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
});

export const listAdminPaymentsQuerySchema = z.object({
  page: z.string().optional(),
  pageSize: z.string().optional(),
  search: z.string().trim().max(80).optional(),
  paymentStatus: z.enum(PAYMENT_DOC_STATUSES).optional(),
  gatewayMode: z.enum(GATEWAY_MODES).optional(),
  sortBy: z.enum(["createdAt", "amountMinor"]).optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
});

export type InitiatePaymentInput = z.infer<typeof initiatePaymentSchema>;
