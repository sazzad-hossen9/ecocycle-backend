import mongoose, { type Types } from "mongoose";

export const GATEWAY_MODES = ["SANDBOX", "LIVE"] as const;
export type GatewayMode = (typeof GATEWAY_MODES)[number];

/**
 * Payment document statuses align with Phase 4 `getCustomerPaidAmountMinor`
 * query (`paymentStatus: "PAID"` + `gatewayMode: "LIVE"` + `amountMinor`).
 * `UNPAID` applies only to CollectionRequest before any attempt exists.
 */
export const PAYMENT_DOC_STATUSES = ["PENDING", "PAID", "FAILED"] as const;
export type PaymentDocStatus = (typeof PAYMENT_DOC_STATUSES)[number];

export const PAYMENT_GATEWAY_OUTCOMES = [
  "SUCCEEDED",
  "FAILED",
  "CANCELLED",
  "EXPIRED",
  "SUPERSEDED",
] as const;
export type PaymentGatewayOutcome = (typeof PAYMENT_GATEWAY_OUTCOMES)[number];

export const PAYMENT_EVENT_TYPES = [
  "INITIATED",
  "GATEWAY_SESSION_CREATED",
  "GATEWAY_INIT_FAILED",
  "GATEWAY_INIT_AMBIGUOUS",
  "SUCCESS_CALLBACK",
  "FAIL_CALLBACK",
  "CANCEL_CALLBACK",
  "IPN",
  "MANUAL_VERIFY",
  "VERIFIED_PAID",
  "VERIFIED_FAILED",
  "VERIFICATION_AMBIGUOUS",
  "SUPERSEDED",
  "AMOUNT_OR_CURRENCY_MISMATCH",
  "DUPLICATE_PAID_CONFLICT",
] as const;
export type PaymentEventType = (typeof PAYMENT_EVENT_TYPES)[number];

export interface IPaymentEvent {
  type: PaymentEventType;
  note: string | null;
  at: Date;
}

export interface IPayment {
  _id: Types.ObjectId;
  requestId: Types.ObjectId;
  requestNumberSnapshot: string;
  customerId: Types.ObjectId;
  customerNameSnapshot: string;
  customerEmailSnapshot: string;
  tranId: string;
  gateway: "SSLCOMMERZ";
  gatewayMode: GatewayMode;
  amountMinor: number;
  currency: "BDT";
  paymentStatus: PaymentDocStatus;
  gatewayOutcome: PaymentGatewayOutcome | null;
  gatewayPageUrl: string | null;
  sessionKey: string | null;
  valId: string | null;
  bankTranId: string | null;
  paymentMethod: string | null;
  cardBrand: string | null;
  storeAmountMinor: number | null;
  failureReason: string | null;
  supersededByTranId: string | null;
  expiresAt: Date;
  paidAt: Date | null;
  verifiedAt: Date | null;
  events: IPaymentEvent[];
  createdAt: Date;
  updatedAt: Date;
}

const paymentEventSchema = new mongoose.Schema<IPaymentEvent>(
  {
    type: { type: String, enum: PAYMENT_EVENT_TYPES, required: true },
    note: { type: String, default: null, trim: true, maxlength: 500 },
    at: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false }
);

const paymentSchema = new mongoose.Schema<IPayment>(
  {
    requestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "CollectionRequest",
      required: true,
    },
    requestNumberSnapshot: { type: String, required: true, trim: true },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    customerNameSnapshot: { type: String, required: true, trim: true },
    customerEmailSnapshot: { type: String, required: true, trim: true },
    tranId: { type: String, required: true, trim: true },
    gateway: {
      type: String,
      enum: ["SSLCOMMERZ"],
      required: true,
      default: "SSLCOMMERZ",
    },
    gatewayMode: {
      type: String,
      enum: GATEWAY_MODES,
      required: true,
    },
    amountMinor: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: (val: number) => Number.isSafeInteger(val) && val > 0,
        message: "amountMinor must be a positive safe integer (paisa).",
      },
    },
    currency: {
      type: String,
      enum: ["BDT"],
      required: true,
      default: "BDT",
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_DOC_STATUSES,
      required: true,
      default: "PENDING",
    },
    gatewayOutcome: {
      type: String,
      enum: [...PAYMENT_GATEWAY_OUTCOMES, null],
      default: null,
    },
    gatewayPageUrl: { type: String, default: null, trim: true },
    sessionKey: { type: String, default: null, trim: true },
    valId: { type: String, default: null, trim: true },
    bankTranId: { type: String, default: null, trim: true },
    paymentMethod: { type: String, default: null, trim: true, maxlength: 120 },
    cardBrand: { type: String, default: null, trim: true, maxlength: 120 },
    storeAmountMinor: {
      type: Number,
      default: null,
      validate: {
        validator: (val: number | null) =>
          val === null || (Number.isSafeInteger(val) && val >= 0),
        message: "storeAmountMinor must be null or a non-negative safe integer.",
      },
    },
    failureReason: { type: String, default: null, trim: true, maxlength: 500 },
    supersededByTranId: { type: String, default: null, trim: true },
    expiresAt: { type: Date, required: true },
    paidAt: { type: Date, default: null },
    verifiedAt: { type: Date, default: null },
    events: {
      type: [paymentEventSchema],
      required: true,
      default: [],
    },
  },
  {
    collection: "payments",
    timestamps: true,
  }
);

paymentSchema.index({ tranId: 1 }, { unique: true });
// Guarantees at database level that a single request can NEVER have two PAID payments.
paymentSchema.index(
  { requestId: 1 },
  {
    unique: true,
    partialFilterExpression: { paymentStatus: "PAID" },
    name: "uniq_paid_payment_per_request",
  }
);
// Prevents replaying the same SSLCommerz val_id across multiple payment documents.
paymentSchema.index(
  { valId: 1 },
  {
    unique: true,
    partialFilterExpression: { valId: { $type: "string" } },
    name: "uniq_val_id_when_present",
  }
);
paymentSchema.index({ customerId: 1, createdAt: -1 });
paymentSchema.index({ customerId: 1, paymentStatus: 1, gatewayMode: 1 });
paymentSchema.index({ requestId: 1, createdAt: -1 });
paymentSchema.index({ gatewayMode: 1, paymentStatus: 1, createdAt: -1 });

export const PaymentModel =
  (mongoose.models.Payment as mongoose.Model<IPayment> | undefined) ??
  mongoose.model<IPayment>("Payment", paymentSchema);
