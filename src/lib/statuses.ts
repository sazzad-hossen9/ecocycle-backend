/**
 * Single source of truth for EcoCycle workflow statuses, pickup slots,
 * and allowed status transitions across Phases 4–7.
 *
 * IMPORTANT: requestStatus and paymentStatus are strictly independent fields.
 * Never infer verified payment solely from requestStatus.
 */

export const REQUEST_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "REJECTED",
  "SCHEDULED",
  "COLLECTED",
  "AWAITING_PAYMENT",
  "PAID",
  "COMPLETED",
  "CANCELLED",
] as const;

export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const PAYMENT_STATUSES = [
  "UNPAID",
  "PENDING",
  "PAID",
  "FAILED",
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PROCESSING_STATUSES = ["PENDING", "PROCESSED"] as const;

export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];

export const CUSTOMER_CANCELLABLE_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "SCHEDULED",
] as const;

export type CustomerCancellableStatus =
  (typeof CUSTOMER_CANCELLABLE_STATUSES)[number];

export const ADMIN_REJECTABLE_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "SCHEDULED",
] as const;

export const ADMIN_CANCELLABLE_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "SCHEDULED",
] as const;

export const ADMIN_REASSIGNABLE_STATUSES = [
  "APPROVED",
  "SCHEDULED",
] as const;

export const ZERO_FEE_DECISIONS = [
  "WAIVED_FOR_RECYCLING",
  "CANCEL_ZERO_FEE",
] as const;

export type ZeroFeeDecision = (typeof ZERO_FEE_DECISIONS)[number];

export const PICKUP_TIME_SLOTS = [
  "09:00-12:00",
  "12:00-15:00",
  "15:00-18:00",
  "18:00-21:00",
] as const;

export type PickupTimeSlot = (typeof PICKUP_TIME_SLOTS)[number];

export const PICKUP_TIME_SLOT_LABELS: Record<PickupTimeSlot, string> = {
  "09:00-12:00": "09:00–12:00 (Morning)",
  "12:00-15:00": "12:00–15:00 (Midday)",
  "15:00-18:00": "15:00–18:00 (Afternoon)",
  "18:00-21:00": "18:00–21:00 (Evening)",
};

/**
 * Allowed requestStatus transitions across the full lifecycle:
 * - Phase 4 (Customer): cancel from REQUESTED | APPROVED | SCHEDULED -> CANCELLED
 * - Phase 5 (Admin): REQUESTED -> APPROVED (assign active Operator);
 *   REQUESTED | APPROVED | SCHEDULED -> REJECTED | CANCELLED;
 *   reassign on APPROVED stays APPROVED; reassign on SCHEDULED atomically
 *   resets SCHEDULED -> APPROVED and clears confirmed schedule fields.
 * - Phase 6 (Operator): APPROVED -> SCHEDULED (and reschedule while SCHEDULED) ->
 *   COLLECTED -> AWAITING_PAYMENT; zero-weight total -> CANCELLED;
 *   PAID (or zero-fee WAIVED_FOR_RECYCLING) -> COMPLETED
 * - Phase 7 (SSLCommerz verified payment): AWAITING_PAYMENT -> PAID
 * - Zero-fee policy: WAIVED_FOR_RECYCLING records immutable zeroFeeResolution without
 *   creating a payment document or marking paymentStatus as PAID.
 */
export const ALLOWED_REQUEST_TRANSITIONS: Record<
  RequestStatus,
  readonly RequestStatus[]
> = {
  REQUESTED: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["SCHEDULED", "REJECTED", "CANCELLED"],
  REJECTED: [],
  SCHEDULED: ["APPROVED", "COLLECTED", "REJECTED", "CANCELLED"],
  COLLECTED: ["AWAITING_PAYMENT", "CANCELLED"],
  AWAITING_PAYMENT: ["PAID", "COMPLETED", "CANCELLED"],
  PAID: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
};

export function isCustomerCancellableStatus(
  status: RequestStatus
): status is CustomerCancellableStatus {
  return (CUSTOMER_CANCELLABLE_STATUSES as readonly string[]).includes(status);
}

/**
 * Single source of truth for whether a collection request is unlocked for
 * recycling sorting and completion:
 * 1. Verified paid request (requestStatus === "PAID" && paymentStatus === "PAID")
 * 2. One-time Admin zero-fee waiver (AWAITING_PAYMENT + UNPAID + positive weight
 *    + finalFeeMinor === 0 + zeroFeeResolution.decision === "WAIVED_FOR_RECYCLING")
 */
export function isRequestRecyclingEligible(doc: {
  requestStatus: RequestStatus;
  paymentStatus: PaymentStatus;
  totalActualWeightGrams: number | null;
  finalFeeMinor: number | null;
  zeroFeeResolution: { decision: ZeroFeeDecision } | null;
}): boolean {
  if (doc.requestStatus === "PAID" && doc.paymentStatus === "PAID") {
    return true;
  }
  return (
    doc.requestStatus === "AWAITING_PAYMENT" &&
    doc.paymentStatus === "UNPAID" &&
    typeof doc.totalActualWeightGrams === "number" &&
    doc.totalActualWeightGrams > 0 &&
    doc.finalFeeMinor === 0 &&
    doc.zeroFeeResolution?.decision === "WAIVED_FOR_RECYCLING"
  );
}
