import mongoose, { Types } from "mongoose";
import { AppError } from "../../lib/http-error.ts";
import { minorToBdtString } from "../../lib/money.ts";
import { escapeRegex } from "../../lib/pagination.ts";
import {
  isRequestRecyclingEligible,
  REQUEST_STATUSES,
  type PaymentStatus,
  type PickupTimeSlot,
  type RequestStatus,
  type ZeroFeeDecision,
} from "../../lib/statuses.ts";
import { gramsToKgString } from "../../lib/weight.ts";
import {
  CollectionRequestModel,
  type ICollectionRequest,
  type ICollectionRequestItem,
} from "../collection-request/collection-request.model.ts";
import requestRepository, {
  toRequestDetailDTO,
  toRequestSummaryDTO,
  type RecyclingRecordSummaryDTO,
  type RequestDetailDTO,
  type RequestSummaryDTO,
} from "../collection-request/collection-request.repository.ts";
import {
  RecyclingRecordModel,
  type IRecyclingRecord,
} from "./recycling.model.ts";

export interface OperatorRequestSummaryDTO extends RequestSummaryDTO {
  customerName: string;
  customerPhone: string | null;
  pickupAddress: string;
  processedItemsCount: number;
  isRecyclingEligible: boolean;
}

export interface OperatorRequestDetailDTO
  extends Omit<RequestDetailDTO, "operator"> {
  canOperatorSchedule: boolean;
  canOperatorCollect: boolean;
  isRecyclingEligible: boolean;
  canOperatorComplete: boolean;
}

export interface OperatorOverviewDTO {
  totalAssignedRequests: number;
  newAssignedRequests: number;
  scheduledPickups: number;
  collectedRequests: number;
  completedRequests: number;
  totalWasteCollectedGrams: number;
  totalWasteCollectedKg: string;
  statusDistribution: { status: RequestStatus; count: number }[];
  categoryDistribution: {
    categoryName: string;
    actualWeightGrams: number;
    actualWeightKg: string;
  }[];
  recentRequests: OperatorRequestSummaryDTO[];
}

export interface RecyclingQueueItemDTO extends OperatorRequestSummaryDTO {
  items: {
    categoryId: string;
    categoryName: string;
    actualWeightGrams: number;
    actualWeightKg: string;
    processingStatus: "PENDING" | "PROCESSED";
  }[];
  recyclingSummary: RecyclingRecordSummaryDTO[];
  zeroFeeDecision: ZeroFeeDecision | null;
  canOperatorComplete: boolean;
}

export function toOperatorRequestSummaryDTO(
  doc: ICollectionRequest
): OperatorRequestSummaryDTO {
  const processedItemsCount = doc.items.filter(
    (item) => item.processingStatus === "PROCESSED"
  ).length;
  return {
    ...toRequestSummaryDTO(doc),
    customerName: doc.customerNameSnapshot,
    customerPhone: doc.customerPhoneSnapshot ?? null,
    pickupAddress: doc.pickupAddress,
    processedItemsCount,
    isRecyclingEligible: isRequestRecyclingEligible(doc),
  };
}

export function toOperatorRequestDetailDTO(
  doc: ICollectionRequest,
  recyclingSummary: RecyclingRecordSummaryDTO[]
): OperatorRequestDetailDTO {
  const base = toRequestDetailDTO(doc, null, recyclingSummary);
  const { operator: _ignoredOperator, ...rest } = base;
  void _ignoredOperator;

  const eligible = isRequestRecyclingEligible(doc);
  const allProcessed =
    doc.items.length > 0 &&
    doc.items.every((item) => item.processingStatus === "PROCESSED") &&
    recyclingSummary.length === doc.items.length &&
    recyclingSummary.every((rec) => rec.processingStatus === "PROCESSED");

  return {
    ...rest,
    canOperatorSchedule:
      doc.requestStatus === "APPROVED" || doc.requestStatus === "SCHEDULED",
    canOperatorCollect: doc.requestStatus === "SCHEDULED",
    isRecyclingEligible: eligible,
    canOperatorComplete: eligible && allProcessed,
  };
}

const findByIdAndOperator = async (
  id: string,
  operatorId: string
): Promise<ICollectionRequest | null> => {
  if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(operatorId)) {
    return null;
  }
  return CollectionRequestModel.findOne({
    _id: new Types.ObjectId(id),
    operatorId: new Types.ObjectId(operatorId),
  })
    .lean<ICollectionRequest>()
    .exec();
};

const listAssignedPaginated = async (params: {
  operatorId: string;
  search?: string;
  requestStatus?: RequestStatus;
  paymentStatus?: PaymentStatus;
  sortBy: "createdAt" | "preferredPickupDate" | "scheduledPickupDate";
  sortOrder: 1 | -1;
  skip: number;
  limit: number;
}): Promise<{ items: ICollectionRequest[]; totalItems: number }> => {
  if (!Types.ObjectId.isValid(params.operatorId)) {
    return { items: [], totalItems: 0 };
  }

  const filter: Record<string, unknown> = {
    operatorId: new Types.ObjectId(params.operatorId),
  };

  if (params.requestStatus) filter.requestStatus = params.requestStatus;
  if (params.paymentStatus) filter.paymentStatus = params.paymentStatus;
  if (params.search) {
    const rx = { $regex: escapeRegex(params.search), $options: "i" };
    filter.$or = [{ requestNumber: rx }, { customerNameSnapshot: rx }];
  }

  const [items, totalItems] = await Promise.all([
    CollectionRequestModel.find(filter)
      .sort({ [params.sortBy]: params.sortOrder, _id: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean<ICollectionRequest[]>()
      .exec(),
    CollectionRequestModel.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
};

const scheduleOrRescheduleAtomically = async (params: {
  id: string;
  operatorId: string;
  expectedStatus: "APPROVED" | "SCHEDULED";
  scheduledPickupDate: string;
  scheduledTimeSlot: PickupTimeSlot;
  previousDate: string | null;
  previousSlot: PickupTimeSlot | null;
  note: string | null;
}): Promise<ICollectionRequest | null> => {
  if (
    !Types.ObjectId.isValid(params.id) ||
    !Types.ObjectId.isValid(params.operatorId)
  ) {
    return null;
  }

  const opOid = new Types.ObjectId(params.operatorId);
  const now = new Date();
  const isReschedule = params.expectedStatus === "SCHEDULED";
  const baseNote = isReschedule
    ? `Pickup rescheduled from ${params.previousDate ?? "unset"} (${params.previousSlot ?? "unset"}) to ${params.scheduledPickupDate} (${params.scheduledTimeSlot}).`
    : `Pickup schedule confirmed for ${params.scheduledPickupDate} (${params.scheduledTimeSlot}).`;
  const auditNote = params.note ? `${baseNote} Note: ${params.note}` : baseNote;

  return CollectionRequestModel.findOneAndUpdate(
    {
      _id: new Types.ObjectId(params.id),
      operatorId: opOid,
      requestStatus: params.expectedStatus,
    },
    {
      $set: {
        requestStatus: "SCHEDULED",
        scheduledPickupDate: params.scheduledPickupDate,
        scheduledTimeSlot: params.scheduledTimeSlot,
      },
      $push: {
        statusHistory: {
          status: "SCHEDULED",
          changedBy: opOid,
          changedByRole: "OPERATOR",
          note: auditNote.slice(0, 500),
          at: now,
        },
      },
    },
    { returnDocument: "after", runValidators: true }
  )
    .lean<ICollectionRequest>()
    .exec();
};

const recordCollectionAtomically = async (params: {
  id: string;
  operatorId: string;
  updatedItems: ICollectionRequestItem[];
  totalActualWeightGrams: number;
  finalFeeMinor: number;
  collectionProofUrl: string | null;
  collectionProofPublicId: string | null;
  collectionNotes: string | null;
}): Promise<ICollectionRequest | null> => {
  if (
    !Types.ObjectId.isValid(params.id) ||
    !Types.ObjectId.isValid(params.operatorId)
  ) {
    return null;
  }

  const opOid = new Types.ObjectId(params.operatorId);
  const now = new Date();
  const isZeroTotalWeight = params.totalActualWeightGrams === 0;

  if (isZeroTotalWeight) {
    return CollectionRequestModel.findOneAndUpdate(
      {
        _id: new Types.ObjectId(params.id),
        operatorId: opOid,
        requestStatus: "SCHEDULED",
      },
      {
        $set: {
          items: params.updatedItems,
          totalActualWeightGrams: 0,
          finalFeeMinor: 0,
          collectedAt: null,
          collectionProofUrl: params.collectionProofUrl,
          collectionProofPublicId: params.collectionProofPublicId,
          collectionNotes: params.collectionNotes,
          requestStatus: "CANCELLED",
          cancelledAt: now,
          cancelledBy: opOid,
          cancellationReason:
            "No waste collected (0 kg total actual weight recorded).",
        },
        $push: {
          statusHistory: {
            status: "CANCELLED",
            changedBy: opOid,
            changedByRole: "OPERATOR",
            note: "No waste collected (0 kg total actual weight); request cancelled automatically.",
            at: now,
          },
        },
      },
      { returnDocument: "after", runValidators: true }
    )
      .lean<ICollectionRequest>()
      .exec();
  }

  const isZeroFee = params.finalFeeMinor === 0;
  const awaitingNote = isZeroFee
    ? `Final fee calculated: BDT 0.00 from ${gramsToKgString(params.totalActualWeightGrams)} kg actual weight. Awaiting one-time Admin zero-fee resolution.`
    : `Final fee calculated: BDT ${minorToBdtString(params.finalFeeMinor)} from ${gramsToKgString(params.totalActualWeightGrams)} kg actual weight.`;

  return CollectionRequestModel.findOneAndUpdate(
    {
      _id: new Types.ObjectId(params.id),
      operatorId: opOid,
      requestStatus: "SCHEDULED",
    },
    {
      $set: {
        items: params.updatedItems,
        totalActualWeightGrams: params.totalActualWeightGrams,
        finalFeeMinor: params.finalFeeMinor,
        collectedAt: now,
        collectionProofUrl: params.collectionProofUrl,
        collectionProofPublicId: params.collectionProofPublicId,
        collectionNotes: params.collectionNotes,
        requestStatus: "AWAITING_PAYMENT",
      },
      $push: {
        statusHistory: {
          $each: [
            {
              status: "COLLECTED",
              changedBy: opOid,
              changedByRole: "OPERATOR",
              note: `Actual waste weights recorded (${gramsToKgString(params.totalActualWeightGrams)} kg total).`,
              at: now,
            },
            {
              status: "AWAITING_PAYMENT",
              changedBy: opOid,
              changedByRole: "OPERATOR",
              note: awaitingNote,
              at: now,
            },
          ],
        },
      },
    },
    { returnDocument: "after", runValidators: true }
  )
    .lean<ICollectionRequest>()
    .exec();
};

const listRecyclingQueuePaginated = async (params: {
  operatorId: string;
  search?: string;
  queueFilter?: "ALL" | "PENDING" | "COMPLETED";
  skip: number;
  limit: number;
}): Promise<{ items: RecyclingQueueItemDTO[]; totalItems: number }> => {
  if (!Types.ObjectId.isValid(params.operatorId)) {
    return { items: [], totalItems: 0 };
  }

  const eligibleOr: Record<string, unknown>[] = [
    { requestStatus: "PAID", paymentStatus: "PAID" },
    {
      requestStatus: "AWAITING_PAYMENT",
      paymentStatus: "UNPAID",
      totalActualWeightGrams: { $gt: 0 },
      finalFeeMinor: 0,
      "zeroFeeResolution.decision": "WAIVED_FOR_RECYCLING",
    },
  ];

  const clauses: Record<string, unknown>[] = [
    { operatorId: new Types.ObjectId(params.operatorId) },
  ];

  if (params.queueFilter === "COMPLETED") {
    clauses.push({ requestStatus: "COMPLETED" });
  } else if (params.queueFilter === "PENDING") {
    clauses.push({ $or: eligibleOr });
  } else {
    clauses.push({ $or: [...eligibleOr, { requestStatus: "COMPLETED" }] });
  }

  if (params.search) {
    const rx = { $regex: escapeRegex(params.search), $options: "i" };
    clauses.push({
      $or: [{ requestNumber: rx }, { customerNameSnapshot: rx }],
    });
  }

  const filter: Record<string, unknown> =
    clauses.length === 1 ? clauses[0]! : { $and: clauses };

  const [docs, totalItems] = await Promise.all([
    CollectionRequestModel.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean<ICollectionRequest[]>()
      .exec(),
    CollectionRequestModel.countDocuments(filter).exec(),
  ]);

  const items: RecyclingQueueItemDTO[] = await Promise.all(
    docs.map(async (doc) => {
      const summary = await requestRepository.getRecyclingSummaryForRequest(
        doc._id
      );
      const base = toOperatorRequestSummaryDTO(doc);
      const eligible = isRequestRecyclingEligible(doc);
      const allProcessed =
        doc.items.length > 0 &&
        doc.items.every((i) => i.processingStatus === "PROCESSED") &&
        summary.length === doc.items.length &&
        summary.every((rec) => rec.processingStatus === "PROCESSED");

      return {
        ...base,
        items: doc.items.map((i) => ({
          categoryId: i.categoryId.toHexString(),
          categoryName: i.categoryNameSnapshot,
          actualWeightGrams: i.actualWeightGrams ?? 0,
          actualWeightKg: gramsToKgString(i.actualWeightGrams ?? 0),
          processingStatus: i.processingStatus,
        })),
        recyclingSummary: summary,
        zeroFeeDecision: doc.zeroFeeResolution?.decision ?? null,
        canOperatorComplete: eligible && allProcessed,
      };
    })
  );

  return { items, totalItems };
};

/**
 * Atomically upserts a single category's recycling record AND flips
 * `collectionRequests.items[].processingStatus` to `"PROCESSED"` inside a
 * MongoDB transaction so both sources of truth never diverge.
 */
const upsertRecyclingRecordInTransaction = async (params: {
  requestId: string;
  categoryId: string;
  operatorId: string;
  recyclableWeightGrams: number;
  nonRecyclableWeightGrams: number;
  recyclingCenterId: Types.ObjectId | null;
  recyclingCenterNameSnapshot: string | null;
  notes: string | null;
}): Promise<{ record: IRecyclingRecord; request: ICollectionRequest }> => {
  if (
    !Types.ObjectId.isValid(params.requestId) ||
    !Types.ObjectId.isValid(params.categoryId) ||
    !Types.ObjectId.isValid(params.operatorId)
  ) {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid identifier.");
  }

  const requestOid = new Types.ObjectId(params.requestId);
  const categoryOid = new Types.ObjectId(params.categoryId);
  const operatorOid = new Types.ObjectId(params.operatorId);
  const client = mongoose.connection.getClient();
  const session = client.startSession();

  try {
    let savedRecord: IRecyclingRecord | null = null;
    let updatedRequest: ICollectionRequest | null = null;

    await session.withTransaction(async () => {
      const doc = await CollectionRequestModel.findOne(
        { _id: requestOid, operatorId: operatorOid },
        null,
        { session }
      )
        .lean<ICollectionRequest>()
        .exec();

      if (!doc) {
        throw new AppError(404, "NOT_FOUND", "Assigned request not found.");
      }

      if (!isRequestRecyclingEligible(doc)) {
        throw new AppError(
          409,
          "NOT_ELIGIBLE_FOR_RECYCLING",
          "Recycling is permitted only after verified payment or Admin zero-fee waiver (WAIVED_FOR_RECYCLING)."
        );
      }

      const item = doc.items.find(
        (entry) => entry.categoryId.toHexString() === params.categoryId
      );
      if (!item || item.actualWeightGrams === null) {
        throw new AppError(
          400,
          "CATEGORY_NOT_IN_REQUEST",
          "Selected category is not part of this collected request."
        );
      }

      const sumGrams =
        params.recyclableWeightGrams + params.nonRecyclableWeightGrams;
      if (sumGrams !== item.actualWeightGrams) {
        throw new AppError(
          400,
          "WEIGHT_RECONCILIATION_MISMATCH",
          `Recyclable + non-recyclable weight (${gramsToKgString(sumGrams)} kg) must equal actual collected weight (${gramsToKgString(item.actualWeightGrams)} kg).`
        );
      }

      const now = new Date();
      savedRecord = await RecyclingRecordModel.findOneAndUpdate(
        { requestId: requestOid, categoryId: categoryOid },
        {
          $set: {
            categoryNameSnapshot: item.categoryNameSnapshot,
            operatorId: operatorOid,
            actualWeightGrams: item.actualWeightGrams,
            recyclableWeightGrams: params.recyclableWeightGrams,
            nonRecyclableWeightGrams: params.nonRecyclableWeightGrams,
            recyclingCenterId: params.recyclingCenterId,
            recyclingCenterNameSnapshot: params.recyclingCenterNameSnapshot,
            notes: params.notes,
            processingStatus: "PROCESSED",
            processedAt: now,
          },
        },
        {
          session,
          upsert: true,
          returnDocument: "after",
          runValidators: true,
        }
      )
        .lean<IRecyclingRecord>()
        .exec();

      updatedRequest = await CollectionRequestModel.findOneAndUpdate(
        { _id: requestOid, operatorId: operatorOid },
        { $set: { "items.$[elem].processingStatus": "PROCESSED" } },
        {
          session,
          arrayFilters: [{ "elem.categoryId": categoryOid }],
          returnDocument: "after",
          runValidators: true,
        }
      )
        .lean<ICollectionRequest>()
        .exec();

      if (!savedRecord || !updatedRequest) {
        throw new Error("Transaction failed to update recycling state.");
      }
    });

    return { record: savedRecord!, request: updatedRequest! };
  } finally {
    await session.endSession();
  }
};

/**
 * Atomically marks an eligible request COMPLETED inside a MongoDB transaction
 * only after EVERY category has a reconciled PROCESSED record.
 */
const completeRequestInTransaction = async (params: {
  requestId: string;
  operatorId: string;
}): Promise<ICollectionRequest> => {
  if (
    !Types.ObjectId.isValid(params.requestId) ||
    !Types.ObjectId.isValid(params.operatorId)
  ) {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid identifier.");
  }

  const requestOid = new Types.ObjectId(params.requestId);
  const operatorOid = new Types.ObjectId(params.operatorId);
  const client = mongoose.connection.getClient();
  const session = client.startSession();

  try {
    let completed: ICollectionRequest | null = null;

    await session.withTransaction(async () => {
      const doc = await CollectionRequestModel.findOne(
        { _id: requestOid, operatorId: operatorOid },
        null,
        { session }
      )
        .lean<ICollectionRequest>()
        .exec();

      if (!doc) {
        throw new AppError(404, "NOT_FOUND", "Assigned request not found.");
      }

      if (!isRequestRecyclingEligible(doc)) {
        throw new AppError(
          409,
          "NOT_ELIGIBLE_FOR_COMPLETION",
          "Request is not eligible for completion."
        );
      }

      const records = await RecyclingRecordModel.find(
        { requestId: requestOid },
        null,
        { session }
      )
        .lean<IRecyclingRecord[]>()
        .exec();

      const recordByCat = new Map(
        records.map((rec) => [rec.categoryId.toHexString(), rec])
      );

      for (const item of doc.items) {
        const rec = recordByCat.get(item.categoryId.toHexString());
        if (
          item.processingStatus !== "PROCESSED" ||
          !rec ||
          rec.processingStatus !== "PROCESSED" ||
          item.actualWeightGrams === null ||
          rec.recyclableWeightGrams + rec.nonRecyclableWeightGrams !==
            item.actualWeightGrams
        ) {
          throw new AppError(
            409,
            "INCOMPLETE_PROCESSING",
            `Category "${item.categoryNameSnapshot}" has not finished recycling reconciliation.`
          );
        }
      }

      const now = new Date();
      completed = await CollectionRequestModel.findOneAndUpdate(
        {
          _id: requestOid,
          operatorId: operatorOid,
          requestStatus: doc.requestStatus,
        },
        {
          $set: { requestStatus: "COMPLETED" },
          $push: {
            statusHistory: {
              status: "COMPLETED",
              changedBy: operatorOid,
              changedByRole: "OPERATOR",
              note: "All waste categories sorted and processed; collection completed.",
              at: now,
            },
          },
        },
        { session, returnDocument: "after", runValidators: true }
      )
        .lean<ICollectionRequest>()
        .exec();

      if (!completed) {
        throw new AppError(
          409,
          "INVALID_STATUS_TRANSITION",
          "Request changed status concurrently. Refresh and try again."
        );
      }
    });

    return completed!;
  } finally {
    await session.endSession();
  }
};

/**
 * One-time immutable Admin resolution for collected zero-fee requests
 * (totalActualWeightGrams > 0 && finalFeeMinor === 0 && paymentStatus === "UNPAID").
 */
const resolveZeroFeeAtomically = async (params: {
  id: string;
  adminId: string;
  decision: ZeroFeeDecision;
  reason: string;
}): Promise<ICollectionRequest | null> => {
  if (
    !Types.ObjectId.isValid(params.id) ||
    !Types.ObjectId.isValid(params.adminId)
  ) {
    return null;
  }

  const adminOid = new Types.ObjectId(params.adminId);
  const now = new Date();
  const isCancel = params.decision === "CANCEL_ZERO_FEE";

  const setFields: Record<string, unknown> = {
    zeroFeeResolution: {
      decision: params.decision,
      reason: params.reason,
      resolvedBy: adminOid,
      resolvedAt: now,
    },
  };
  if (isCancel) {
    // Preserve collectedAt, totalActualWeightGrams, and items[].actualWeightGrams for analytics
    setFields.requestStatus = "CANCELLED";
    setFields.cancelledAt = now;
    setFields.cancelledBy = adminOid;
    setFields.cancellationReason = params.reason;
  }

  const auditNote = isCancel
    ? `Zero-fee resolution (CANCEL_ZERO_FEE): ${params.reason}`
    : `Zero-fee resolution (WAIVED_FOR_RECYCLING): unlocked for recycling without payment document. Reason: ${params.reason}`;

  return CollectionRequestModel.findOneAndUpdate(
    {
      _id: new Types.ObjectId(params.id),
      requestStatus: "AWAITING_PAYMENT",
      paymentStatus: "UNPAID",
      totalActualWeightGrams: { $gt: 0 },
      finalFeeMinor: 0,
      zeroFeeResolution: null,
    },
    {
      $set: setFields,
      $push: {
        statusHistory: {
          status: isCancel ? "CANCELLED" : "AWAITING_PAYMENT",
          changedBy: adminOid,
          changedByRole: "ADMIN",
          note: auditNote.slice(0, 500),
          at: now,
        },
      },
    },
    { returnDocument: "after", runValidators: true }
  )
    .lean<ICollectionRequest>()
    .exec();
};

const getOperatorOverview = async (
  operatorId: string
): Promise<OperatorOverviewDTO> => {
  const emptyCounts = Object.fromEntries(
    REQUEST_STATUSES.map((s) => [s, 0])
  ) as Record<RequestStatus, number>;

  if (!Types.ObjectId.isValid(operatorId)) {
    return {
      totalAssignedRequests: 0,
      newAssignedRequests: 0,
      scheduledPickups: 0,
      collectedRequests: 0,
      completedRequests: 0,
      totalWasteCollectedGrams: 0,
      totalWasteCollectedKg: "0",
      statusDistribution: REQUEST_STATUSES.map((status) => ({
        status,
        count: 0,
      })),
      categoryDistribution: [],
      recentRequests: [],
    };
  }

  const opOid = new Types.ObjectId(operatorId);

  const [facetResult, recentDocs] = await Promise.all([
    CollectionRequestModel.aggregate<{
      statusCounts: { _id: RequestStatus; count: number }[];
      collectedCount: { count: number }[];
      totalCollectedWeight: { totalGrams: number }[];
      categoryWeights: { _id: string; actualWeightGrams: number }[];
    }>([
      { $match: { operatorId: opOid } },
      {
        $facet: {
          statusCounts: [
            { $group: { _id: "$requestStatus", count: { $sum: 1 } } },
          ],
          collectedCount: [
            {
              $match: {
                collectedAt: { $ne: null },
                requestStatus: { $nin: ["COMPLETED", "CANCELLED"] },
              },
            },
            { $count: "count" },
          ],
          totalCollectedWeight: [
            {
              $match: {
                collectedAt: { $ne: null },
                totalActualWeightGrams: { $type: "number", $gte: 0 },
              },
            },
            {
              $group: {
                _id: null,
                totalGrams: { $sum: "$totalActualWeightGrams" },
              },
            },
          ],
          categoryWeights: [
            { $match: { collectedAt: { $ne: null } } },
            { $unwind: "$items" },
            {
              $match: {
                "items.actualWeightGrams": { $type: "number", $gte: 0 },
              },
            },
            {
              $group: {
                _id: "$items.categoryNameSnapshot",
                actualWeightGrams: { $sum: "$items.actualWeightGrams" },
              },
            },
            { $sort: { actualWeightGrams: -1 } },
          ],
        },
      },
    ]).exec(),
    CollectionRequestModel.find({ operatorId: opOid })
      .sort({ updatedAt: -1, _id: -1 })
      .limit(5)
      .lean<ICollectionRequest[]>()
      .exec(),
  ]);

  let totalAssignedRequests = 0;
  for (const row of facetResult[0]?.statusCounts ?? []) {
    if (row._id in emptyCounts) {
      emptyCounts[row._id] = row.count;
      totalAssignedRequests += row.count;
    }
  }

  const totalWasteCollectedGrams =
    facetResult[0]?.totalCollectedWeight[0]?.totalGrams ?? 0;

  return {
    totalAssignedRequests,
    newAssignedRequests: emptyCounts.APPROVED,
    scheduledPickups: emptyCounts.SCHEDULED,
    collectedRequests: facetResult[0]?.collectedCount[0]?.count ?? 0,
    completedRequests: emptyCounts.COMPLETED,
    totalWasteCollectedGrams,
    totalWasteCollectedKg: gramsToKgString(totalWasteCollectedGrams),
    statusDistribution: REQUEST_STATUSES.map((status) => ({
      status,
      count: emptyCounts[status],
    })),
    categoryDistribution: (facetResult[0]?.categoryWeights ?? []).map((c) => ({
      categoryName: c._id,
      actualWeightGrams: c.actualWeightGrams,
      actualWeightKg: gramsToKgString(c.actualWeightGrams),
    })),
    recentRequests: recentDocs.map(toOperatorRequestSummaryDTO),
  };
};

export default {
  findByIdAndOperator,
  listAssignedPaginated,
  scheduleOrRescheduleAtomically,
  recordCollectionAtomically,
  listRecyclingQueuePaginated,
  upsertRecyclingRecordInTransaction,
  completeRequestInTransaction,
  resolveZeroFeeAtomically,
  getOperatorOverview,
};
