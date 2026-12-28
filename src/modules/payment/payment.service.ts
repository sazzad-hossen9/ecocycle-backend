import { randomBytes } from "node:crypto";
import { AppError } from "../../lib/http-error.ts";
import { minorToBdtString } from "../../lib/money.ts";
import { buildPaginationMeta } from "../../lib/pagination.ts";
import requestRepository from "../collection-request/collection-request.repository.ts";
import notificationService from "../notification/notification.service.ts";
import type { CreateNotificationInput } from "../notification/notification.repository.ts";
import type {
  GatewayMode,
  IPayment,
  PaymentDocStatus,
  PaymentEventType,
} from "./payment.model.ts";
import paymentRepository, {
  toAdminPaymentDTO,
  toCustomerPaymentDTO,
  type AdminPaymentDTO,
  type AdminRevenueSummaryDTO,
  type CustomerPaymentDTO,
} from "./payment.repository.ts";
import {
  getActiveGatewayMode,
  initiateSslcommerzSession,
  queryByTranId,
  validateByValId,
} from "./sslcommerz.client.ts";

const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes (never marks FAILED on expiry alone)

function generateTranId(): string {
  return `ECP-${randomBytes(8).toString("hex").toUpperCase()}`;
}

export interface VerifyOutcome {
  kind:
    | "PAID"
    | "ALREADY_PAID"
    | "FAILED"
    | "PENDING"
    | "MISMATCH"
    | "DUPLICATE_CONFLICT"
    | "MODE_MISMATCH"
    | "NOT_FOUND"
    | "REQUEST_INELIGIBLE";
  payment: IPayment | null;
}

const initiatePayment = async (
  customerId: string,
  requestId: string
): Promise<{
  payment: CustomerPaymentDTO;
  gatewayPageUrl: string | null;
  ambiguous: boolean;
  message: string;
}> => {
  const gatewayMode = getActiveGatewayMode();
  const tranId = generateTranId();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  const { payment, request } =
    await paymentRepository.createPendingAttemptInTransaction({
      requestId,
      customerId,
      tranId,
      gatewayMode,
      expiresAt,
    });

  const initResult = await initiateSslcommerzSession({
    mode: gatewayMode,
    tranId: payment.tranId,
    amountMinor: payment.amountMinor,
    requestNumber: request.requestNumber,
    customerName: request.customerNameSnapshot,
    customerEmail: request.customerEmailSnapshot,
    customerPhone: request.customerPhoneSnapshot ?? null,
    pickupAddress: request.pickupAddress,
    areaCity: request.areaCitySnapshot,
  });

  if (initResult.kind === "CREATED") {
    const saved = await paymentRepository.recordInitSessionCreated(
      payment._id,
      initResult.gatewayPageUrl,
      initResult.sessionKey
    );
    return {
      payment: toCustomerPaymentDTO(saved ?? payment, true),
      gatewayPageUrl: initResult.gatewayPageUrl,
      ambiguous: false,
      message: "Redirecting to SSLCommerz secure checkout.",
    };
  }

  if (initResult.kind === "FAILED") {
    const failed = await paymentRepository.markInitFailedInTransaction({
      paymentId: payment._id,
      requestId: request._id,
      tranId: payment.tranId,
      reason: initResult.reason,
    });
    throw new AppError(
      502,
      "GATEWAY_INIT_FAILED",
      failed?.failureReason ?? "SSLCommerz could not start a checkout session."
    );
  }

  // Mandatory rule: timeout / ambiguous init MUST remain PENDING and be queried later.
  const ambig = await paymentRepository.appendEvent(
    payment._id,
    "GATEWAY_INIT_AMBIGUOUS",
    initResult.reason
  );
  return {
    payment: toCustomerPaymentDTO(ambig ?? payment, false),
    gatewayPageUrl: null,
    ambiguous: true,
    message:
      "The payment gateway did not respond clearly. This attempt stays PENDING — check payment status before retrying.",
  };
};

/**
 * Shared server-side verification engine for callbacks (/success, /fail, /cancel),
 * IPN webhooks, and manual Customer status checks.
 */
const verifyAndReconcile = async (params: {
  tranId: string;
  valId?: string | null;
  sourceEvent: PaymentEventType;
  requireCustomerId?: string;
}): Promise<VerifyOutcome> => {
  const cleanTranId = params.tranId.trim();
  if (!cleanTranId) {
    return { kind: "NOT_FOUND", payment: null };
  }

  const payment = await paymentRepository.findByTranId(cleanTranId);
  if (!payment) {
    return { kind: "NOT_FOUND", payment: null };
  }

  if (
    params.requireCustomerId &&
    payment.customerId.toHexString() !== params.requireCustomerId
  ) {
    throw new AppError(404, "NOT_FOUND", "Payment record not found.");
  }

  // Mandatory rule: NEVER use credentials of one mode to verify another mode;
  // NEVER mutate historical payment records on mode mismatch.
  const activeMode = getActiveGatewayMode();
  if (payment.gatewayMode !== activeMode) {
    console.warn(
      `SSLCommerz mode mismatch blocked without mutation (tranId=${payment.tranId})`
    );
    return { kind: "MODE_MISMATCH", payment };
  }

  if (payment.paymentStatus === "PAID") {
    return { kind: "ALREADY_PAID", payment };
  }

  const hasValId = Boolean(params.valId && params.valId.trim().length > 0);
  let gatewayResult = hasValId
    ? await validateByValId(payment.gatewayMode, params.valId!.trim())
    : await queryByTranId(payment.gatewayMode, payment.tranId);

  // Never let a caller-supplied val_id mark a PENDING payment FAILED on its own:
  // re-query the authoritative transaction by tran_id whenever val_id doesn't validate.
  if (hasValId && gatewayResult.kind === "FAILED") {
    gatewayResult = await queryByTranId(payment.gatewayMode, payment.tranId);
  }

  if (gatewayResult.kind === "VALID") {
    const tx = gatewayResult.tx;
    if (
      tx.tranId !== payment.tranId ||
      tx.currency !== payment.currency ||
      tx.amountMinor !== payment.amountMinor ||
      !tx.valId
    ) {
      const flagged = await paymentRepository.appendEvent(
        payment._id,
        "AMOUNT_OR_CURRENCY_MISMATCH",
        `Verification mismatch (currency=${tx.currency || "?"}, amountMinor=${String(tx.amountMinor)}).`
      );
      return { kind: "MISMATCH", payment: flagged ?? payment };
    }

    const txOutcome = await paymentRepository.markPaymentPaidInTransaction({
      paymentId: payment._id,
      requestId: payment.requestId,
      tranId: payment.tranId,
      valId: tx.valId,
      bankTranId: tx.bankTranId,
      paymentMethod: tx.cardType,
      cardBrand: tx.cardBrand,
      storeAmountMinor: tx.storeAmountMinor,
      sourceEvent: params.sourceEvent,
    });

    // Emit PAYMENT_COMPLETED strictly ONCE on fresh transition to PAID (never on duplicate IPN/ALREADY_PAID).
    if (txOutcome.outcome === "PAID") {
      try {
        const reqDoc = await requestRepository.findById(
          payment.requestId.toHexString()
        );
        const modeTag = payment.gatewayMode === "SANDBOX" ? " (Sandbox test)" : "";
        const items: CreateNotificationInput[] = [
          {
            recipientId: payment.customerId,
            type: "PAYMENT_COMPLETED",
            title: `Payment verified${modeTag} (${payment.requestNumberSnapshot})`,
            message: `BDT ${minorToBdtString(payment.amountMinor)} verified server-side via SSLCommerz (tran_id: ${payment.tranId}).`,
            entityType: "PAYMENT",
            entityId: payment._id,
            actionUrl: `/dashboard/requests/${payment.requestId.toHexString()}`,
          },
        ];
        if (reqDoc?.operatorId) {
          items.push({
            recipientId: reqDoc.operatorId,
            type: "PAYMENT_COMPLETED",
            title: `Request paid${modeTag} (${payment.requestNumberSnapshot})`,
            message: "Customer payment has been verified. This request is now unlocked for sorting and recycling.",
            entityType: "COLLECTION_REQUEST",
            entityId: payment.requestId,
            actionUrl: `/operator/requests/${payment.requestId.toHexString()}`,
          });
        }
        await notificationService.notifySafe(items);
      } catch (err) {
        console.error(
          "Payment notification lookup failed (non-fatal):",
          err instanceof Error ? err.name : "UnknownError"
        );
      }
    }

    return { kind: txOutcome.outcome, payment: txOutcome.payment };
  }

  if (gatewayResult.kind === "FAILED") {
    // Reject mismatched tranId from gateway before ever marking FAILED.
    if (gatewayResult.tranId && gatewayResult.tranId !== payment.tranId) {
      const flagged = await paymentRepository.appendEvent(
        payment._id,
        "VERIFICATION_AMBIGUOUS",
        "Gateway returned failure for a mismatched transaction ID."
      );
      return { kind: "PENDING", payment: flagged ?? payment };
    }
    const updated = await paymentRepository.markPaymentFailedInTransaction({
      paymentId: payment._id,
      requestId: payment.requestId,
      tranId: payment.tranId,
      outcome: gatewayResult.outcome,
      reason: gatewayResult.reason,
      sourceEvent: params.sourceEvent,
    });
    return { kind: "FAILED", payment: updated ?? payment };
  }

  // PENDING or AMBIGUOUS -> NEVER mark FAILED!
  const updated =
    gatewayResult.kind === "AMBIGUOUS"
      ? await paymentRepository.appendEvent(
          payment._id,
          "VERIFICATION_AMBIGUOUS",
          gatewayResult.reason
        )
      : payment;
  return { kind: "PENDING", payment: updated ?? payment };
};

const verifyForCustomer = async (
  tranId: string,
  customerId: string
): Promise<{ outcome: VerifyOutcome["kind"]; payment: CustomerPaymentDTO }> => {
  const res = await verifyAndReconcile({
    tranId,
    sourceEvent: "MANUAL_VERIFY",
    requireCustomerId: customerId,
  });

  if (res.kind === "NOT_FOUND" || !res.payment) {
    throw new AppError(404, "NOT_FOUND", "Payment record not found.");
  }
  if (res.kind === "MODE_MISMATCH") {
    throw new AppError(
      409,
      "GATEWAY_MODE_MISMATCH",
      "This historical payment was created under a different gateway mode and cannot be re-verified under the active mode."
    );
  }

  return {
    outcome: res.kind,
    payment: toCustomerPaymentDTO(res.payment, res.payment.paymentStatus === "PENDING"),
  };
};

const listCustomerPayments = async (params: {
  customerId: string;
  page: number;
  pageSize: number;
  search?: string;
  paymentStatus?: PaymentDocStatus;
  gatewayMode?: GatewayMode;
  sortOrder: 1 | -1;
}) => {
  const skip = (params.page - 1) * params.pageSize;
  const { items, totalItems } = await paymentRepository.listByCustomerPaginated(
    { ...params, skip, limit: params.pageSize }
  );
  return {
    data: items.map((doc) => toCustomerPaymentDTO(doc, doc.paymentStatus === "PENDING")),
    pagination: buildPaginationMeta(params.page, params.pageSize, totalItems),
  };
};

const getCustomerPaymentById = async (
  id: string,
  customerId: string
): Promise<CustomerPaymentDTO> => {
  const doc = await paymentRepository.findByIdAndCustomer(id, customerId);
  if (!doc) {
    throw new AppError(404, "NOT_FOUND", "Payment record not found.");
  }
  return toCustomerPaymentDTO(doc, doc.paymentStatus === "PENDING");
};

const listAdminPayments = async (params: {
  page: number;
  pageSize: number;
  search?: string;
  paymentStatus?: PaymentDocStatus;
  gatewayMode?: GatewayMode;
  sortBy: "createdAt" | "amountMinor";
  sortOrder: 1 | -1;
}) => {
  const skip = (params.page - 1) * params.pageSize;
  const { items, totalItems } = await paymentRepository.listAdminPaginated({
    ...params,
    skip,
    limit: params.pageSize,
  });
  return {
    data: items.map(toAdminPaymentDTO),
    pagination: buildPaginationMeta(params.page, params.pageSize, totalItems),
  };
};

const getAdminPaymentById = async (id: string): Promise<AdminPaymentDTO> => {
  const doc = await paymentRepository.findById(id);
  if (!doc) {
    throw new AppError(404, "NOT_FOUND", "Payment record not found.");
  }
  return toAdminPaymentDTO(doc);
};

const getAdminRevenueSummary = async (): Promise<AdminRevenueSummaryDTO> =>
  paymentRepository.getAdminRevenueSummary();

export default {
  initiatePayment,
  verifyAndReconcile,
  verifyForCustomer,
  listCustomerPayments,
  getCustomerPaymentById,
  listAdminPayments,
  getAdminPaymentById,
  getAdminRevenueSummary,
};
