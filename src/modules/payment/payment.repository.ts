import mongoose, { Types } from "mongoose";
import { AppError } from "../../lib/http-error.ts";
import { minorToBdtString } from "../../lib/money.ts";
import { escapeRegex } from "../../lib/pagination.ts";
import {
  CollectionRequestModel,
  type ICollectionRequest,
} from "../collection-request/collection-request.model.ts";
import {
  PaymentModel,
  type GatewayMode,
  type IPayment,
  type IPaymentEvent,
  type PaymentDocStatus,
  type PaymentEventType,
  type PaymentGatewayOutcome,
} from "./payment.model.ts";

export interface CustomerPaymentDTO {
  id: string;
  requestId: string;
  requestNumber: string;
  tranId: string;
  gateway: "SSLCOMMERZ";
  gatewayMode: GatewayMode;
  amountMinor: number;
  amountBdt: string;
  currency: "BDT";
  paymentStatus: PaymentDocStatus;
  gatewayOutcome: PaymentGatewayOutcome | null;
  gatewayPageUrl: string | null;
  paymentMethod: string | null;
  cardBrand: string | null;
  bankTranId: string | null;
  failureReason: string | null;
  expiresAt: Date;
  paidAt: Date | null;
  verifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AdminPaymentDTO extends CustomerPaymentDTO {
  customerId: string;
  customerName: string;
  customerEmail: string;
  valId: string | null;
  storeAmountMinor: number | null;
  storeAmountBdt: string | null;
  supersededByTranId: string | null;
  events: IPaymentEvent[];
}

export interface AdminRevenueSummaryDTO {
  actualRevenueMinor: number;
  actualRevenueBdt: string;
  actualPaidCount: number;
  sandboxPaidMinor: number;
  sandboxPaidBdt: string;
  sandboxPaidCount: number;
  zeroFeeWaivedRequestCount: number;
}

export function toCustomerPaymentDTO(
  doc: IPayment,
  includeGatewayUrl = false
): CustomerPaymentDTO {
  return {
    id: doc._id.toHexString(),
    requestId: doc.requestId.toHexString(),
    requestNumber: doc.requestNumberSnapshot,
    tranId: doc.tranId,
    gateway: doc.gateway,
    gatewayMode: doc.gatewayMode,
    amountMinor: doc.amountMinor,
    amountBdt: minorToBdtString(doc.amountMinor),
    currency: doc.currency,
    paymentStatus: doc.paymentStatus,
    gatewayOutcome: doc.gatewayOutcome ?? null,
    // Expose checkout URL only when active/requested — never leak sessionKey.
    gatewayPageUrl:
      includeGatewayUrl && doc.paymentStatus === "PENDING"
        ? (doc.gatewayPageUrl ?? null)
        : null,
    paymentMethod: doc.paymentMethod ?? null,
    cardBrand: doc.cardBrand ?? null,
    bankTranId: doc.bankTranId ?? null,
    failureReason: doc.failureReason ?? null,
    expiresAt: doc.expiresAt,
    paidAt: doc.paidAt ?? null,
    verifiedAt: doc.verifiedAt ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export function toAdminPaymentDTO(doc: IPayment): AdminPaymentDTO {
  return {
    ...toCustomerPaymentDTO(doc, false),
    customerId: doc.customerId.toHexString(),
    customerName: doc.customerNameSnapshot,
    customerEmail: doc.customerEmailSnapshot,
    valId: doc.valId ?? null,
    storeAmountMinor: doc.storeAmountMinor ?? null,
    storeAmountBdt:
      doc.storeAmountMinor !== null && doc.storeAmountMinor !== undefined
        ? minorToBdtString(doc.storeAmountMinor)
        : null,
    supersededByTranId: doc.supersededByTranId ?? null,
    events: doc.events,
  };
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === 11000
  );
}

const findByTranId = async (tranId: string): Promise<IPayment | null> =>
  PaymentModel.findOne({ tranId: tranId.trim() }).lean<IPayment>().exec();

const findById = async (id: string): Promise<IPayment | null> => {
  if (!Types.ObjectId.isValid(id)) return null;
  return PaymentModel.findById(id).lean<IPayment>().exec();
};

const findByIdAndCustomer = async (
  id: string,
  customerId: string
): Promise<IPayment | null> => {
  if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(customerId)) {
    return null;
  }
  return PaymentModel.findOne({
    _id: new Types.ObjectId(id),
    customerId: new Types.ObjectId(customerId),
  })
    .lean<IPayment>()
    .exec();
};

const appendEvent = async (
  paymentId: Types.ObjectId,
  type: PaymentEventType,
  note: string | null
): Promise<IPayment | null> => {
  return PaymentModel.findByIdAndUpdate(
    paymentId,
    {
      $push: {
        events: {
          $each: [{ type, note: note ? note.slice(0, 500) : null, at: new Date() }],
          $slice: -40,
        },
      },
    },
    { returnDocument: "after" }
  )
    .lean<IPayment>()
    .exec();
};

/**
 * Atomically checks eligibility, inserts a PENDING payment attempt, and sets
 * collectionRequest.paymentStatus="PENDING" + activePaymentTranId=tranId inside
 * a single MongoDB transaction.
 */
const createPendingAttemptInTransaction = async (params: {
  requestId: string;
  customerId: string;
  tranId: string;
  gatewayMode: GatewayMode;
  expiresAt: Date;
}): Promise<{ payment: IPayment; request: ICollectionRequest }> => {
  const requestOid = new Types.ObjectId(params.requestId);
  const customerOid = new Types.ObjectId(params.customerId);
  const client = mongoose.connection.getClient();
  const session = client.startSession();

  try {
    let createdPayment: IPayment | null = null;
    let updatedRequest: ICollectionRequest | null = null;

    await session.withTransaction(async () => {
      const reqDoc = await CollectionRequestModel.findOne(
        { _id: requestOid, customerId: customerOid },
        null,
        { session }
      )
        .lean<ICollectionRequest>()
        .exec();

      if (!reqDoc) {
        throw new AppError(404, "NOT_FOUND", "Collection request not found.");
      }

      // Mandatory zero-fee rule: zero-fee / waived requests NEVER enter payments.
      if (reqDoc.zeroFeeResolution !== null || reqDoc.finalFeeMinor === 0) {
        throw new AppError(
          400,
          "PAYMENT_NOT_APPLICABLE",
          "Zero-fee or waived requests do not require online payment."
        );
      }

      if (
        reqDoc.requestStatus === "PAID" ||
        reqDoc.paymentStatus === "PAID" ||
        reqDoc.requestStatus === "COMPLETED"
      ) {
        throw new AppError(
          409,
          "ALREADY_PAID",
          "This collection request has already been paid."
        );
      }

      if (
        reqDoc.requestStatus !== "AWAITING_PAYMENT" ||
        reqDoc.totalActualWeightGrams === null ||
        reqDoc.totalActualWeightGrams <= 0 ||
        reqDoc.finalFeeMinor === null ||
        reqDoc.finalFeeMinor <= 0
      ) {
        throw new AppError(
          409,
          "PAYMENT_NOT_ELIGIBLE",
          "Payment can only be initiated for collected AWAITING_PAYMENT requests with a positive final fee."
        );
      }

      if (
        reqDoc.activePaymentTranId !== null ||
        reqDoc.paymentStatus === "PENDING"
      ) {
        throw new AppError(
          409,
          "PAYMENT_ALREADY_PENDING",
          "A payment attempt is already pending for this request. Check its status before starting a new attempt."
        );
      }

      const now = new Date();
      updatedRequest = await CollectionRequestModel.findOneAndUpdate(
        {
          _id: requestOid,
          customerId: customerOid,
          requestStatus: "AWAITING_PAYMENT",
          paymentStatus: { $in: ["UNPAID", "FAILED"] },
          activePaymentTranId: null,
          zeroFeeResolution: null,
          finalFeeMinor: { $gt: 0 },
        },
        {
          $set: {
            paymentStatus: "PENDING",
            activePaymentTranId: params.tranId,
          },
        },
        { session, returnDocument: "after", runValidators: true }
      )
        .lean<ICollectionRequest>()
        .exec();

      if (!updatedRequest) {
        throw new AppError(
          409,
          "PAYMENT_ALREADY_PENDING",
          "Another payment attempt was initiated concurrently. Refresh and check status."
        );
      }

      const created = await PaymentModel.create(
        [
          {
            requestId: requestOid,
            requestNumberSnapshot: reqDoc.requestNumber,
            customerId: customerOid,
            customerNameSnapshot: reqDoc.customerNameSnapshot,
            customerEmailSnapshot: reqDoc.customerEmailSnapshot,
            tranId: params.tranId,
            gateway: "SSLCOMMERZ",
            gatewayMode: params.gatewayMode,
            amountMinor: reqDoc.finalFeeMinor,
            currency: "BDT",
            paymentStatus: "PENDING",
            gatewayOutcome: null,
            gatewayPageUrl: null,
            sessionKey: null,
            valId: null,
            bankTranId: null,
            paymentMethod: null,
            cardBrand: null,
            storeAmountMinor: null,
            failureReason: null,
            supersededByTranId: null,
            expiresAt: params.expiresAt,
            paidAt: null,
            verifiedAt: null,
            events: [
              {
                type: "INITIATED",
                note: `Payment attempt initiated (${params.gatewayMode}).`,
                at: now,
              },
            ],
          },
        ],
        { session }
      );

      createdPayment = created[0]!.toObject();
    });

    return { payment: createdPayment!, request: updatedRequest! };
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      throw new AppError(
        409,
        "PAYMENT_ALREADY_PENDING",
        "Duplicate payment initiation detected. Refresh and check payment status."
      );
    }
    throw err;
  } finally {
    await session.endSession();
  }
};

const recordInitSessionCreated = async (
  paymentId: Types.ObjectId,
  gatewayPageUrl: string,
  sessionKey: string | null
): Promise<IPayment | null> => {
  return PaymentModel.findOneAndUpdate(
    { _id: paymentId, paymentStatus: "PENDING" },
    {
      $set: { gatewayPageUrl, sessionKey },
      $push: {
        events: {
          type: "GATEWAY_SESSION_CREATED",
          note: "SSLCommerz checkout session created.",
          at: new Date(),
        },
      },
    },
    { returnDocument: "after" }
  )
    .lean<IPayment>()
    .exec();
};

const markInitFailedInTransaction = async (params: {
  paymentId: Types.ObjectId;
  requestId: Types.ObjectId;
  tranId: string;
  reason: string;
}): Promise<IPayment | null> => {
  const client = mongoose.connection.getClient();
  const session = client.startSession();
  try {
    let updated: IPayment | null = null;
    await session.withTransaction(async () => {
      updated = await PaymentModel.findOneAndUpdate(
        { _id: params.paymentId, paymentStatus: "PENDING" },
        {
          $set: {
            paymentStatus: "FAILED",
            gatewayOutcome: "FAILED",
            failureReason: params.reason.slice(0, 500),
          },
          $push: {
            events: {
              type: "GATEWAY_INIT_FAILED",
              note: params.reason.slice(0, 500),
              at: new Date(),
            },
          },
        },
        { session, returnDocument: "after", runValidators: true }
      )
        .lean<IPayment>()
        .exec();

      if (updated) {
        await CollectionRequestModel.findOneAndUpdate(
          {
            _id: params.requestId,
            activePaymentTranId: params.tranId,
            paymentStatus: "PENDING",
          },
          {
            $set: {
              paymentStatus: "FAILED",
              activePaymentTranId: null,
            },
          },
          { session }
        ).exec();
      }
    });
    return updated;
  } finally {
    await session.endSession();
  }
};

/**
 * Atomically marks a verified payment PAID, supersedes any OTHER PENDING attempts
 * for the same request (supporting delayed success from older attempts!), and
 * transitions collectionRequest -> PAID / PAID / activePaymentTranId = null.
 */
const markPaymentPaidInTransaction = async (params: {
  paymentId: Types.ObjectId;
  requestId: Types.ObjectId;
  tranId: string;
  valId: string;
  bankTranId: string | null;
  paymentMethod: string | null;
  cardBrand: string | null;
  storeAmountMinor: number | null;
  sourceEvent: PaymentEventType;
}): Promise<
  | { outcome: "PAID"; payment: IPayment }
  | { outcome: "ALREADY_PAID"; payment: IPayment }
  | { outcome: "DUPLICATE_CONFLICT"; payment: IPayment }
  | { outcome: "REQUEST_INELIGIBLE"; payment: IPayment }
> => {
  const client = mongoose.connection.getClient();
  const session = client.startSession();
  const now = new Date();

  try {
    let result:
      | { outcome: "PAID"; payment: IPayment }
      | { outcome: "ALREADY_PAID"; payment: IPayment }
      | { outcome: "DUPLICATE_CONFLICT"; payment: IPayment }
      | { outcome: "REQUEST_INELIGIBLE"; payment: IPayment }
      | null = null;

    await session.withTransaction(async () => {
      const current = await PaymentModel.findById(params.paymentId, null, {
        session,
      })
        .lean<IPayment>()
        .exec();

      if (!current) {
        throw new AppError(404, "NOT_FOUND", "Payment record not found.");
      }

      if (current.paymentStatus === "PAID") {
        result = { outcome: "ALREADY_PAID", payment: current };
        return;
      }

      const otherPaid = await PaymentModel.findOne(
        {
          requestId: params.requestId,
          _id: { $ne: params.paymentId },
          paymentStatus: "PAID",
        },
        null,
        { session }
      )
        .lean<IPayment>()
        .exec();

      if (otherPaid) {
        const flagged = await PaymentModel.findByIdAndUpdate(
          params.paymentId,
          {
            $push: {
              events: {
                $each: [
                  {
                    type: "DUPLICATE_PAID_CONFLICT",
                    note: `Request already has verified PAID payment ${otherPaid.tranId}. Manual reconciliation required.`,
                    at: now,
                  },
                ],
                $slice: -40,
              },
            },
          },
          { session, returnDocument: "after" }
        )
          .lean<IPayment>()
          .exec();
        result = {
          outcome: "DUPLICATE_CONFLICT",
          payment: flagged ?? current,
        };
        return;
      }

      const reqDoc = await CollectionRequestModel.findById(
        params.requestId,
        null,
        { session }
      )
        .lean<ICollectionRequest>()
        .exec();

      if (
        !reqDoc ||
        reqDoc.zeroFeeResolution !== null ||
        reqDoc.finalFeeMinor !== current.amountMinor ||
        (reqDoc.requestStatus !== "AWAITING_PAYMENT" &&
          reqDoc.requestStatus !== "PAID")
      ) {
        result = { outcome: "REQUEST_INELIGIBLE", payment: current };
        return;
      }

      const winning = await PaymentModel.findByIdAndUpdate(
        params.paymentId,
        {
          $set: {
            paymentStatus: "PAID",
            gatewayOutcome: "SUCCEEDED",
            valId: params.valId,
            bankTranId: params.bankTranId,
            paymentMethod: params.paymentMethod,
            cardBrand: params.cardBrand,
            storeAmountMinor: params.storeAmountMinor,
            failureReason: null,
            supersededByTranId: null,
            paidAt: now,
            verifiedAt: now,
          },
          $push: {
            events: {
              $each: [
                {
                  type: params.sourceEvent,
                  note: `Received trigger for verified val_id ${params.valId}.`,
                  at: now,
                },
                {
                  type: "VERIFIED_PAID",
                  note: `Verified server-side with SSLCommerz (${current.gatewayMode}, BDT ${minorToBdtString(current.amountMinor)}).`,
                  at: now,
                },
              ],
              $slice: -40,
            },
          },
        },
        { session, returnDocument: "after", runValidators: true }
      )
        .lean<IPayment>()
        .exec();

      if (!winning) {
        throw new Error("Failed to mark payment as PAID.");
      }

      // Safely supersede any other PENDING attempts (delayed success winning over newer attempt).
      await PaymentModel.updateMany(
        {
          requestId: params.requestId,
          _id: { $ne: params.paymentId },
          paymentStatus: "PENDING",
        },
        {
          $set: {
            paymentStatus: "FAILED",
            gatewayOutcome: "SUPERSEDED",
            supersededByTranId: params.tranId,
            failureReason: `Superseded by verified successful payment ${params.tranId}.`,
          },
          $push: {
            events: {
              $each: [
                {
                  type: "SUPERSEDED",
                  note: `Superseded by verified payment ${params.tranId}.`,
                  at: now,
                },
              ],
              $slice: -40,
            },
          },
        },
        { session }
      ).exec();

      // Mandatory history convention: changedBy = customerId, changedByRole = "CUSTOMER"
      await CollectionRequestModel.findByIdAndUpdate(
        params.requestId,
        {
          $set: {
            requestStatus: "PAID",
            paymentStatus: "PAID",
            activePaymentTranId: null,
          },
          $push: {
            statusHistory: {
              status: "PAID",
              changedBy: reqDoc.customerId,
              changedByRole: "CUSTOMER",
              note: `Payment verified server-side via SSLCommerz (tran_id: ${params.tranId}, val_id: ${params.valId}).`,
              at: now,
            },
          },
        },
        { session, runValidators: true }
      ).exec();

      result = { outcome: "PAID", payment: winning };
    });

    return result!;
  } catch (err) {
    // Handle unique partial index race (duplicate PAID or duplicate val_id) safely
    if (isDuplicateKeyError(err)) {
      const latest = await findByTranId(params.tranId);
      if (latest && latest.paymentStatus === "PAID") {
        return { outcome: "ALREADY_PAID", payment: latest };
      }
      if (latest) {
        const flagged = await appendEvent(
          latest._id,
          "DUPLICATE_PAID_CONFLICT",
          `Concurrent unique index conflict prevented duplicate PAID record (tran_id: ${params.tranId}).`
        );
        return { outcome: "DUPLICATE_CONFLICT", payment: flagged ?? latest };
      }
    }
    throw err;
  } finally {
    await session.endSession();
  }
};

const markPaymentFailedInTransaction = async (params: {
  paymentId: Types.ObjectId;
  requestId: Types.ObjectId;
  tranId: string;
  outcome: "FAILED" | "CANCELLED" | "EXPIRED";
  reason: string;
  sourceEvent: PaymentEventType;
}): Promise<IPayment | null> => {
  const client = mongoose.connection.getClient();
  const session = client.startSession();
  const now = new Date();

  try {
    let updated: IPayment | null = null;
    await session.withTransaction(async () => {
      // Never overwrite PAID.
      updated = await PaymentModel.findOneAndUpdate(
        { _id: params.paymentId, paymentStatus: "PENDING" },
        {
          $set: {
            paymentStatus: "FAILED",
            gatewayOutcome: params.outcome,
            failureReason: params.reason.slice(0, 500),
            verifiedAt: now,
          },
          $push: {
            events: {
              $each: [
                { type: params.sourceEvent, note: null, at: now },
                {
                  type: "VERIFIED_FAILED",
                  note: `${params.outcome}: ${params.reason}`.slice(0, 500),
                  at: now,
                },
              ],
              $slice: -40,
            },
          },
        },
        { session, returnDocument: "after", runValidators: true }
      )
        .lean<IPayment>()
        .exec();

      if (updated) {
        // Release active lock ONLY if this payment is still the active attempt.
        await CollectionRequestModel.findOneAndUpdate(
          {
            _id: params.requestId,
            activePaymentTranId: params.tranId,
            paymentStatus: "PENDING",
          },
          {
            $set: {
              paymentStatus: "FAILED",
              activePaymentTranId: null,
            },
          },
          { session }
        ).exec();
      }
    });
    return updated;
  } finally {
    await session.endSession();
  }
};

const listByCustomerPaginated = async (params: {
  customerId: string;
  search?: string;
  paymentStatus?: PaymentDocStatus;
  gatewayMode?: GatewayMode;
  sortOrder: 1 | -1;
  skip: number;
  limit: number;
}): Promise<{ items: IPayment[]; totalItems: number }> => {
  if (!Types.ObjectId.isValid(params.customerId)) {
    return { items: [], totalItems: 0 };
  }
  const filter: Record<string, unknown> = {
    customerId: new Types.ObjectId(params.customerId),
  };
  if (params.paymentStatus) filter.paymentStatus = params.paymentStatus;
  if (params.gatewayMode) filter.gatewayMode = params.gatewayMode;
  if (params.search) {
    const rx = { $regex: escapeRegex(params.search), $options: "i" };
    filter.$or = [{ tranId: rx }, { requestNumberSnapshot: rx }];
  }

  const [items, totalItems] = await Promise.all([
    PaymentModel.find(filter)
      .sort({ createdAt: params.sortOrder, _id: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean<IPayment[]>()
      .exec(),
    PaymentModel.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
};

const listAdminPaginated = async (params: {
  search?: string;
  paymentStatus?: PaymentDocStatus;
  gatewayMode?: GatewayMode;
  sortBy: "createdAt" | "amountMinor";
  sortOrder: 1 | -1;
  skip: number;
  limit: number;
}): Promise<{ items: IPayment[]; totalItems: number }> => {
  const filter: Record<string, unknown> = {};
  if (params.paymentStatus) filter.paymentStatus = params.paymentStatus;
  if (params.gatewayMode) filter.gatewayMode = params.gatewayMode;
  if (params.search) {
    const rx = { $regex: escapeRegex(params.search), $options: "i" };
    filter.$or = [
      { tranId: rx },
      { requestNumberSnapshot: rx },
      { customerNameSnapshot: rx },
    ];
  }

  const [items, totalItems] = await Promise.all([
    PaymentModel.find(filter)
      .sort({ [params.sortBy]: params.sortOrder, _id: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean<IPayment[]>()
      .exec(),
    PaymentModel.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
};

const getAdminRevenueSummary = async (): Promise<AdminRevenueSummaryDTO> => {
  const [byMode, zeroFeeWaivedRequestCount] = await Promise.all([
    PaymentModel.aggregate<{
      _id: GatewayMode;
      totalMinor: number;
      count: number;
    }>([
      { $match: { paymentStatus: "PAID" } },
      {
        $group: {
          _id: "$gatewayMode",
          totalMinor: { $sum: "$amountMinor" },
          count: { $sum: 1 },
        },
      },
    ]).exec(),
    CollectionRequestModel.countDocuments({
      "zeroFeeResolution.decision": "WAIVED_FOR_RECYCLING",
    }).exec(),
  ]);

  let actualRevenueMinor = 0;
  let actualPaidCount = 0;
  let sandboxPaidMinor = 0;
  let sandboxPaidCount = 0;

  for (const row of byMode) {
    if (row._id === "LIVE") {
      actualRevenueMinor = row.totalMinor;
      actualPaidCount = row.count;
    } else if (row._id === "SANDBOX") {
      sandboxPaidMinor = row.totalMinor;
      sandboxPaidCount = row.count;
    }
  }

  return {
    actualRevenueMinor,
    actualRevenueBdt: minorToBdtString(actualRevenueMinor),
    actualPaidCount,
    sandboxPaidMinor,
    sandboxPaidBdt: minorToBdtString(sandboxPaidMinor),
    sandboxPaidCount,
    zeroFeeWaivedRequestCount,
  };
};

export default {
  findByTranId,
  findById,
  findByIdAndCustomer,
  appendEvent,
  createPendingAttemptInTransaction,
  recordInitSessionCreated,
  markInitFailedInTransaction,
  markPaymentPaidInTransaction,
  markPaymentFailedInTransaction,
  listByCustomerPaginated,
  listAdminPaginated,
  getAdminRevenueSummary,
};
