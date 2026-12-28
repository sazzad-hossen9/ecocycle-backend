import mongoose, { Types } from "mongoose";
import { minorToBdtString } from "../../lib/money.ts";
import { escapeRegex } from "../../lib/pagination.ts";
import {
  ADMIN_CANCELLABLE_STATUSES,
  ADMIN_REASSIGNABLE_STATUSES,
  ADMIN_REJECTABLE_STATUSES,
  CUSTOMER_CANCELLABLE_STATUSES,
  REQUEST_STATUSES,
  type PaymentStatus,
  type PickupTimeSlot,
  type ProcessingStatus,
  type RequestStatus,
  type ZeroFeeDecision,
} from "../../lib/statuses.ts";
import { gramsToKgString } from "../../lib/weight.ts";
import {
  CollectionRequestModel,
  type ICollectionRequest,
  type ICollectionRequestItem,
} from "./collection-request.model.ts";

export interface RequestItemDTO {
  categoryId: string;
  categoryName: string;
  categorySlug: string;
  unitPricePerKgMinor: number;
  unitPricePerKgBdt: string;
  estimatedWeightGrams: number;
  estimatedWeightKg: string;
  estimatedLineFeeMinor: number;
  estimatedLineFeeBdt: string;
  actualWeightGrams: number | null;
  actualWeightKg: string | null;
  actualLineFeeMinor: number | null;
  actualLineFeeBdt: string | null;
  description: string | null;
  wasteImageUrl: string | null;
  processingStatus: ProcessingStatus;
}

export interface RequestSummaryDTO {
  id: string;
  requestNumber: string;
  areaName: string;
  areaCity: string;
  preferredPickupDate: string;
  preferredTimeSlot: PickupTimeSlot;
  scheduledPickupDate: string | null;
  scheduledTimeSlot: PickupTimeSlot | null;
  itemCount: number;
  categoryNames: string[];
  totalEstimatedWeightGrams: number;
  totalEstimatedWeightKg: string;
  estimatedFeeMinor: number;
  estimatedFeeBdt: string;
  totalActualWeightGrams: number | null;
  totalActualWeightKg: string | null;
  finalFeeMinor: number | null;
  finalFeeBdt: string | null;
  requestStatus: RequestStatus;
  paymentStatus: PaymentStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface RequestDetailDTO extends RequestSummaryDTO {
  pickupAddress: string;
  instructions: string | null;
  customer: {
    name: string;
    email: string;
    phone: string | null;
  };
  operator: {
    name: string;
    phone: string | null;
    image: string | null;
  } | null;
  items: RequestItemDTO[];
  collectedAt: Date | null;
  collectionNotes: string | null;
  collectionProofUrl: string | null;
  rejectionReason: string | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  zeroFeeResolution: {
    decision: ZeroFeeDecision;
    reason: string;
    resolvedAt: Date;
  } | null;
  statusHistory: {
    status: RequestStatus;
    changedByRole: string;
    note: string | null;
    at: Date;
  }[];
  recyclingSummary: RecyclingRecordSummaryDTO[];
  activePaymentTranId: string | null;
  canCustomerCancel: boolean;
}

export interface RecyclingRecordSummaryDTO {
  categoryId: string;
  actualWeightGrams: number;
  actualWeightKg: string;
  recyclableWeightGrams: number;
  recyclableWeightKg: string;
  nonRecyclableWeightGrams: number;
  nonRecyclableWeightKg: string;
  processingStatus: ProcessingStatus;
  recyclingCenterId: string | null;
  recyclingCenterName: string | null;
  notes: string | null;
  processedAt: Date | null;
}

export interface CustomerOverviewDTO {
  totalRequests: number;
  pendingRequests: number;
  scheduledPickups: number;
  completedCollections: number;
  totalWasteCollectedGrams: number;
  totalWasteCollectedKg: string;
  totalAmountPaidMinor: number;
  totalAmountPaidBdt: string;
  statusDistribution: Record<RequestStatus, number>;
  recentRequests: RequestSummaryDTO[];
}

export interface AdminRequestSummaryDTO extends RequestSummaryDTO {
  customerName: string;
  customerEmail: string;
  operatorId: string | null;
  operatorName: string | null;
}

export interface AdminOperatorSnippet {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  image: string | null;
  isActive: boolean;
}

export interface AdminRequestDetailDTO extends Omit<RequestDetailDTO, "operator"> {
  operator: AdminOperatorSnippet | null;
  canAdminApprove: boolean;
  canAdminReject: boolean;
  canAdminReassign: boolean;
  canAdminCancel: boolean;
}

function toItemDTO(item: ICollectionRequestItem): RequestItemDTO {
  return {
    categoryId: item.categoryId.toHexString(),
    categoryName: item.categoryNameSnapshot,
    categorySlug: item.categorySlugSnapshot,
    unitPricePerKgMinor: item.unitPricePerKgMinorSnapshot,
    unitPricePerKgBdt: minorToBdtString(item.unitPricePerKgMinorSnapshot),
    estimatedWeightGrams: item.estimatedWeightGrams,
    estimatedWeightKg: gramsToKgString(item.estimatedWeightGrams),
    estimatedLineFeeMinor: item.estimatedLineFeeMinor,
    estimatedLineFeeBdt: minorToBdtString(item.estimatedLineFeeMinor),
    actualWeightGrams: item.actualWeightGrams ?? null,
    actualWeightKg:
      item.actualWeightGrams !== null && item.actualWeightGrams !== undefined
        ? gramsToKgString(item.actualWeightGrams)
        : null,
    actualLineFeeMinor: item.actualLineFeeMinor ?? null,
    actualLineFeeBdt:
      item.actualLineFeeMinor !== null && item.actualLineFeeMinor !== undefined
        ? minorToBdtString(item.actualLineFeeMinor)
        : null,
    description: item.description ?? null,
    wasteImageUrl: item.wasteImageUrl ?? null,
    processingStatus: item.processingStatus,
  };
}

export function toRequestSummaryDTO(
  doc: ICollectionRequest
): RequestSummaryDTO {
  return {
    id: doc._id.toHexString(),
    requestNumber: doc.requestNumber,
    areaName: doc.areaNameSnapshot,
    areaCity: doc.areaCitySnapshot,
    preferredPickupDate: doc.preferredPickupDate,
    preferredTimeSlot: doc.preferredTimeSlot,
    scheduledPickupDate: doc.scheduledPickupDate ?? null,
    scheduledTimeSlot: doc.scheduledTimeSlot ?? null,
    itemCount: doc.items.length,
    categoryNames: doc.items.map((item) => item.categoryNameSnapshot),
    totalEstimatedWeightGrams: doc.totalEstimatedWeightGrams,
    totalEstimatedWeightKg: gramsToKgString(doc.totalEstimatedWeightGrams),
    estimatedFeeMinor: doc.estimatedFeeMinor,
    estimatedFeeBdt: minorToBdtString(doc.estimatedFeeMinor),
    totalActualWeightGrams: doc.totalActualWeightGrams ?? null,
    totalActualWeightKg:
      doc.totalActualWeightGrams !== null &&
      doc.totalActualWeightGrams !== undefined
        ? gramsToKgString(doc.totalActualWeightGrams)
        : null,
    finalFeeMinor: doc.finalFeeMinor ?? null,
    finalFeeBdt:
      doc.finalFeeMinor !== null && doc.finalFeeMinor !== undefined
        ? minorToBdtString(doc.finalFeeMinor)
        : null,
    requestStatus: doc.requestStatus,
    paymentStatus: doc.paymentStatus,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export function toRequestDetailDTO(
  doc: ICollectionRequest,
  operatorInfo: { name: string; phone: string | null; image: string | null } | null,
  recyclingSummary: RecyclingRecordSummaryDTO[]
): RequestDetailDTO {
  const canCustomerCancel = (
    CUSTOMER_CANCELLABLE_STATUSES as readonly string[]
  ).includes(doc.requestStatus);

  return {
    ...toRequestSummaryDTO(doc),
    pickupAddress: doc.pickupAddress,
    instructions: doc.instructions ?? null,
    customer: {
      name: doc.customerNameSnapshot,
      email: doc.customerEmailSnapshot,
      phone: doc.customerPhoneSnapshot ?? null,
    },
    operator: operatorInfo,
    items: doc.items.map(toItemDTO),
    collectedAt: doc.collectedAt ?? null,
    collectionNotes: doc.collectionNotes ?? null,
    collectionProofUrl: doc.collectionProofUrl ?? null,
    rejectionReason: doc.rejectionReason ?? null,
    cancelledAt: doc.cancelledAt ?? null,
    cancellationReason: doc.cancellationReason ?? null,
    zeroFeeResolution: doc.zeroFeeResolution
      ? {
          decision: doc.zeroFeeResolution.decision,
          reason: doc.zeroFeeResolution.reason,
          resolvedAt: doc.zeroFeeResolution.resolvedAt,
        }
      : null,
    statusHistory: doc.statusHistory.map((entry) => ({
      status: entry.status,
      changedByRole: entry.changedByRole,
      note: entry.note ?? null,
      at: entry.at,
    })),
    recyclingSummary,
    activePaymentTranId: doc.activePaymentTranId ?? null,
    canCustomerCancel,
  };
}

export function toAdminRequestSummaryDTO(
  doc: ICollectionRequest
): AdminRequestSummaryDTO {
  return {
    ...toRequestSummaryDTO(doc),
    customerName: doc.customerNameSnapshot,
    customerEmail: doc.customerEmailSnapshot,
    operatorId: doc.operatorId ? doc.operatorId.toHexString() : null,
    operatorName: doc.operatorNameSnapshot ?? null,
  };
}

export function toAdminRequestDetailDTO(
  doc: ICollectionRequest,
  operatorInfo: AdminOperatorSnippet | null,
  recyclingSummary: RecyclingRecordSummaryDTO[]
): AdminRequestDetailDTO {
  const base = toRequestDetailDTO(doc, null, recyclingSummary);
  return {
    ...base,
    operator: operatorInfo,
    canAdminApprove: doc.requestStatus === "REQUESTED",
    canAdminReject: (ADMIN_REJECTABLE_STATUSES as readonly string[]).includes(
      doc.requestStatus
    ),
    canAdminReassign: (
      ADMIN_REASSIGNABLE_STATUSES as readonly string[]
    ).includes(doc.requestStatus),
    canAdminCancel: (ADMIN_CANCELLABLE_STATUSES as readonly string[]).includes(
      doc.requestStatus
    ),
  };
}

const findById = async (id: string): Promise<ICollectionRequest | null> => {
  if (!Types.ObjectId.isValid(id)) return null;
  return CollectionRequestModel.findById(id)
    .lean<ICollectionRequest>()
    .exec();
};

const listAdminPaginated = async (params: {
  search?: string;
  requestStatus?: RequestStatus;
  paymentStatus?: PaymentStatus;
  sortBy: "createdAt" | "preferredPickupDate";
  sortOrder: 1 | -1;
  skip: number;
  limit: number;
}): Promise<{ items: ICollectionRequest[]; totalItems: number }> => {
  const filter: Record<string, unknown> = {};

  if (params.requestStatus) {
    filter.requestStatus = params.requestStatus;
  }
  if (params.paymentStatus) {
    filter.paymentStatus = params.paymentStatus;
  }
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

const approveAndAssignAtomically = async (params: {
  id: string;
  adminId: string;
  operatorId: Types.ObjectId;
  operatorName: string;
  note: string | null;
}): Promise<ICollectionRequest | null> => {
  if (!Types.ObjectId.isValid(params.id) || !Types.ObjectId.isValid(params.adminId)) {
    return null;
  }
  const now = new Date();
  const auditNote =
    params.note ?? `Approved and assigned to Operator ${params.operatorName}.`;

  return CollectionRequestModel.findOneAndUpdate(
    {
      _id: new Types.ObjectId(params.id),
      requestStatus: "REQUESTED",
    },
    {
      $set: {
        requestStatus: "APPROVED",
        operatorId: params.operatorId,
        operatorNameSnapshot: params.operatorName,
      },
      $push: {
        statusHistory: {
          status: "APPROVED",
          changedBy: new Types.ObjectId(params.adminId),
          changedByRole: "ADMIN",
          note: auditNote,
          at: now,
        },
      },
    },
    { returnDocument: "after", runValidators: true }
  )
    .lean<ICollectionRequest>()
    .exec();
};

const rejectAtomically = async (params: {
  id: string;
  adminId: string;
  reason: string;
}): Promise<ICollectionRequest | null> => {
  if (!Types.ObjectId.isValid(params.id) || !Types.ObjectId.isValid(params.adminId)) {
    return null;
  }
  const now = new Date();

  return CollectionRequestModel.findOneAndUpdate(
    {
      _id: new Types.ObjectId(params.id),
      requestStatus: { $in: ADMIN_REJECTABLE_STATUSES },
    },
    {
      $set: {
        requestStatus: "REJECTED",
        rejectionReason: params.reason,
      },
      $push: {
        statusHistory: {
          status: "REJECTED",
          changedBy: new Types.ObjectId(params.adminId),
          changedByRole: "ADMIN",
          note: params.reason,
          at: now,
        },
      },
    },
    { returnDocument: "after", runValidators: true }
  )
    .lean<ICollectionRequest>()
    .exec();
};

const reassignOperatorAtomically = async (params: {
  id: string;
  adminId: string;
  expectedStatus: "APPROVED" | "SCHEDULED";
  newOperatorId: Types.ObjectId;
  newOperatorName: string;
  previousOperatorName: string;
  reason: string | null;
}): Promise<ICollectionRequest | null> => {
  if (!Types.ObjectId.isValid(params.id) || !Types.ObjectId.isValid(params.adminId)) {
    return null;
  }
  const now = new Date();
  const isScheduled = params.expectedStatus === "SCHEDULED";

  const setFields: Record<string, unknown> = {
    operatorId: params.newOperatorId,
    operatorNameSnapshot: params.newOperatorName,
  };
  // Option B: reassigning on a SCHEDULED request atomically resets to APPROVED
  // and clears confirmed schedule fields while preserving pickup address & preferred date.
  if (isScheduled) {
    setFields.requestStatus = "APPROVED";
    setFields.scheduledPickupDate = null;
    setFields.scheduledTimeSlot = null;
  }

  const baseNote = isScheduled
    ? `Operator reassigned from ${params.previousOperatorName} to ${params.newOperatorName}; confirmed schedule cleared for re-scheduling.`
    : `Operator reassigned from ${params.previousOperatorName} to ${params.newOperatorName}.`;
  const auditNote = params.reason ? `${baseNote} Reason: ${params.reason}` : baseNote;

  return CollectionRequestModel.findOneAndUpdate(
    {
      _id: new Types.ObjectId(params.id),
      requestStatus: params.expectedStatus,
      operatorId: { $ne: params.newOperatorId },
    },
    {
      $set: setFields,
      $push: {
        statusHistory: {
          status: "APPROVED",
          changedBy: new Types.ObjectId(params.adminId),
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

const cancelAtomicallyByAdmin = async (params: {
  id: string;
  adminId: string;
  reason: string | null;
}): Promise<ICollectionRequest | null> => {
  if (!Types.ObjectId.isValid(params.id) || !Types.ObjectId.isValid(params.adminId)) {
    return null;
  }
  const adminOid = new Types.ObjectId(params.adminId);
  const now = new Date();

  return CollectionRequestModel.findOneAndUpdate(
    {
      _id: new Types.ObjectId(params.id),
      requestStatus: { $in: ADMIN_CANCELLABLE_STATUSES },
    },
    {
      $set: {
        requestStatus: "CANCELLED",
        cancelledAt: now,
        cancelledBy: adminOid,
        cancellationReason: params.reason,
      },
      $push: {
        statusHistory: {
          status: "CANCELLED",
          changedBy: adminOid,
          changedByRole: "ADMIN",
          note: params.reason ?? "Cancelled by Admin before collection.",
          at: now,
        },
      },
    },
    { returnDocument: "after", runValidators: true }
  )
    .lean<ICollectionRequest>()
    .exec();
};

const create = async (
  data: Omit<ICollectionRequest, "_id" | "createdAt" | "updatedAt">
): Promise<ICollectionRequest> => {
  const doc = await CollectionRequestModel.create(data);
  return doc.toObject();
};

const listByCustomerPaginated = async (params: {
  customerId: string;
  search?: string;
  requestStatus?: RequestStatus;
  paymentStatus?: PaymentStatus;
  sortBy: "createdAt" | "preferredPickupDate";
  sortOrder: 1 | -1;
  skip: number;
  limit: number;
}): Promise<{ items: ICollectionRequest[]; totalItems: number }> => {
  if (!Types.ObjectId.isValid(params.customerId)) {
    return { items: [], totalItems: 0 };
  }

  const filter: Record<string, unknown> = {
    customerId: new Types.ObjectId(params.customerId),
  };

  if (params.requestStatus) {
    filter.requestStatus = params.requestStatus;
  }
  if (params.paymentStatus) {
    filter.paymentStatus = params.paymentStatus;
  }
  if (params.search) {
    filter.requestNumber = {
      $regex: escapeRegex(params.search),
      $options: "i",
    };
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

const findByIdAndCustomer = async (
  id: string,
  customerId: string
): Promise<ICollectionRequest | null> => {
  if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(customerId)) {
    return null;
  }
  return CollectionRequestModel.findOne({
    _id: new Types.ObjectId(id),
    customerId: new Types.ObjectId(customerId),
  })
    .lean<ICollectionRequest>()
    .exec();
};

const cancelAtomicallyByCustomer = async (params: {
  id: string;
  customerId: string;
  reason: string | null;
}): Promise<ICollectionRequest | null> => {
  if (
    !Types.ObjectId.isValid(params.id) ||
    !Types.ObjectId.isValid(params.customerId)
  ) {
    return null;
  }

  const customerOid = new Types.ObjectId(params.customerId);
  const now = new Date();

  return CollectionRequestModel.findOneAndUpdate(
    {
      _id: new Types.ObjectId(params.id),
      customerId: customerOid,
      requestStatus: { $in: CUSTOMER_CANCELLABLE_STATUSES },
    },
    {
      $set: {
        requestStatus: "CANCELLED",
        cancelledAt: now,
        cancelledBy: customerOid,
        cancellationReason: params.reason,
      },
      $push: {
        statusHistory: {
          status: "CANCELLED",
          changedBy: customerOid,
          changedByRole: "CUSTOMER",
          note: params.reason ?? "Cancelled by customer before collection.",
          at: now,
        },
      },
    },
    { returnDocument: "after", runValidators: true }
  )
    .lean<ICollectionRequest>()
    .exec();
};

const getRecyclingSummaryForRequest = async (
  requestId: Types.ObjectId
): Promise<RecyclingRecordSummaryDTO[]> => {
  const db = mongoose.connection.db;
  if (!db) return [];

  try {
    const docs = await db
      .collection("recyclingRecords")
      .find({ requestId })
      .sort({ createdAt: 1 })
      .toArray();

    return docs.map((raw) => {
      const actualG =
        typeof raw.actualWeightGrams === "number" ? raw.actualWeightGrams : 0;
      const recyclableG =
        typeof raw.recyclableWeightGrams === "number"
          ? raw.recyclableWeightGrams
          : 0;
      const nonRecyclableG =
        typeof raw.nonRecyclableWeightGrams === "number"
          ? raw.nonRecyclableWeightGrams
          : 0;
      return {
        categoryId: String(raw.categoryId ?? ""),
        actualWeightGrams: actualG,
        actualWeightKg: gramsToKgString(actualG),
        recyclableWeightGrams: recyclableG,
        recyclableWeightKg: gramsToKgString(recyclableG),
        nonRecyclableWeightGrams: nonRecyclableG,
        nonRecyclableWeightKg: gramsToKgString(nonRecyclableG),
        processingStatus:
          raw.processingStatus === "PROCESSED" ? "PROCESSED" : "PENDING",
        recyclingCenterId:
          raw.recyclingCenterId instanceof Types.ObjectId
            ? raw.recyclingCenterId.toHexString()
            : typeof raw.recyclingCenterId === "string" &&
                Types.ObjectId.isValid(raw.recyclingCenterId)
              ? raw.recyclingCenterId
              : null,
        recyclingCenterName:
          typeof raw.recyclingCenterNameSnapshot === "string"
            ? raw.recyclingCenterNameSnapshot
            : null,
        notes: typeof raw.notes === "string" ? raw.notes : null,
        processedAt: raw.processedAt instanceof Date ? raw.processedAt : null,
      };
    });
  } catch {
    return [];
  }
};

const getCustomerPaidAmountMinor = async (
  customerOid: Types.ObjectId
): Promise<number> => {
  const db = mongoose.connection.db;
  if (!db) return 0;

  // Strictly count verified PAID LIVE transactions (never SANDBOX, never inferred from requestStatus).
  try {
    const rows = await db
      .collection("payments")
      .aggregate<{ totalMinor: number }>([
        {
          $match: {
            customerId: customerOid,
            paymentStatus: "PAID",
            gatewayMode: "LIVE",
          },
        },
        {
          $group: {
            _id: null,
            totalMinor: { $sum: "$amountMinor" },
          },
        },
      ])
      .toArray();

    const total = rows[0]?.totalMinor ?? 0;
    return Number.isSafeInteger(total) && total >= 0 ? total : 0;
  } catch {
    return 0;
  }
};

const getCustomerOverview = async (
  customerId: string
): Promise<CustomerOverviewDTO> => {
  const emptyDistribution = Object.fromEntries(
    REQUEST_STATUSES.map((s) => [s, 0])
  ) as Record<RequestStatus, number>;

  if (!Types.ObjectId.isValid(customerId)) {
    return {
      totalRequests: 0,
      pendingRequests: 0,
      scheduledPickups: 0,
      completedCollections: 0,
      totalWasteCollectedGrams: 0,
      totalWasteCollectedKg: "0",
      totalAmountPaidMinor: 0,
      totalAmountPaidBdt: "0.00",
      statusDistribution: emptyDistribution,
      recentRequests: [],
    };
  }

  const customerOid = new Types.ObjectId(customerId);

  const [facetResult, recentDocs, totalAmountPaidMinor] = await Promise.all([
    CollectionRequestModel.aggregate<{
      statusCounts: { _id: RequestStatus; count: number }[];
      collectedWeight: { totalGrams: number }[];
    }>([
      { $match: { customerId: customerOid } },
      {
        $facet: {
          statusCounts: [
            { $group: { _id: "$requestStatus", count: { $sum: 1 } } },
          ],
          // Count actual collected waste using collectedAt + recorded integer grams
          // (includes CANCEL_ZERO_FEE collected requests in later phases).
          collectedWeight: [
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
        },
      },
    ]).exec(),
    CollectionRequestModel.find({ customerId: customerOid })
      .sort({ createdAt: -1, _id: -1 })
      .limit(5)
      .lean<ICollectionRequest[]>()
      .exec(),
    getCustomerPaidAmountMinor(customerOid),
  ]);

  let totalRequests = 0;
  for (const row of facetResult[0]?.statusCounts ?? []) {
    if (row._id in emptyDistribution) {
      emptyDistribution[row._id] = row.count;
      totalRequests += row.count;
    }
  }

  const totalWasteCollectedGrams =
    facetResult[0]?.collectedWeight[0]?.totalGrams ?? 0;

  return {
    totalRequests,
    pendingRequests: emptyDistribution.REQUESTED,
    scheduledPickups: emptyDistribution.SCHEDULED,
    completedCollections: emptyDistribution.COMPLETED,
    totalWasteCollectedGrams,
    totalWasteCollectedKg: gramsToKgString(totalWasteCollectedGrams),
    totalAmountPaidMinor,
    totalAmountPaidBdt: minorToBdtString(totalAmountPaidMinor),
    statusDistribution: emptyDistribution,
    recentRequests: recentDocs.map(toRequestSummaryDTO),
  };
};

export default {
  create,
  findById,
  listByCustomerPaginated,
  listAdminPaginated,
  findByIdAndCustomer,
  cancelAtomicallyByCustomer,
  approveAndAssignAtomically,
  rejectAtomically,
  reassignOperatorAtomically,
  cancelAtomicallyByAdmin,
  getRecyclingSummaryForRequest,
  getCustomerOverview,
};
