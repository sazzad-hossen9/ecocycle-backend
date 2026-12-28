import mongoose, { type Types } from "mongoose";
import { ROLES, type Role } from "../../lib/roles.ts";
import {
  PAYMENT_STATUSES,
  PICKUP_TIME_SLOTS,
  PROCESSING_STATUSES,
  REQUEST_STATUSES,
  ZERO_FEE_DECISIONS,
  type PaymentStatus,
  type PickupTimeSlot,
  type ProcessingStatus,
  type RequestStatus,
  type ZeroFeeDecision,
} from "../../lib/statuses.ts";

export interface ICollectionRequestItem {
  categoryId: Types.ObjectId;
  categoryNameSnapshot: string;
  categorySlugSnapshot: string;
  unitPricePerKgMinorSnapshot: number;
  estimatedWeightGrams: number;
  estimatedLineFeeMinor: number;
  actualWeightGrams: number | null;
  actualLineFeeMinor: number | null;
  description: string | null;
  wasteImageUrl: string | null;
  wasteImagePublicId: string | null;
  processingStatus: ProcessingStatus;
}

export interface IStatusHistoryEntry {
  status: RequestStatus;
  changedBy: Types.ObjectId;
  changedByRole: Role;
  note: string | null;
  at: Date;
}

/**
 * Immutable one-time Admin resolution for collected requests where
 * totalActualWeightGrams > 0 and finalFeeMinor === 0.
 * Zero-fee waived requests NEVER create payment docs or set paymentStatus="PAID".
 */
export interface IZeroFeeResolution {
  decision: ZeroFeeDecision;
  reason: string;
  resolvedBy: Types.ObjectId;
  resolvedAt: Date;
}

export interface ICollectionRequest {
  _id: Types.ObjectId;
  requestNumber: string;
  customerId: Types.ObjectId;
  customerNameSnapshot: string;
  customerEmailSnapshot: string;
  customerPhoneSnapshot: string | null;
  operatorId: Types.ObjectId | null;
  operatorNameSnapshot: string | null;
  areaId: Types.ObjectId;
  areaNameSnapshot: string;
  areaCitySnapshot: string;
  pickupAddress: string;
  preferredPickupDate: string; // YYYY-MM-DD (Asia/Dhaka local calendar date)
  preferredTimeSlot: PickupTimeSlot;
  scheduledPickupDate: string | null;
  scheduledTimeSlot: PickupTimeSlot | null;
  instructions: string | null;
  items: ICollectionRequestItem[];
  totalEstimatedWeightGrams: number;
  estimatedFeeMinor: number;
  totalActualWeightGrams: number | null;
  finalFeeMinor: number | null;
  requestStatus: RequestStatus;
  paymentStatus: PaymentStatus;
  activePaymentTranId: string | null;
  zeroFeeResolution: IZeroFeeResolution | null;
  collectedAt: Date | null;
  collectionNotes: string | null;
  collectionProofUrl: string | null;
  collectionProofPublicId: string | null;
  rejectionReason: string | null;
  cancelledAt: Date | null;
  cancelledBy: Types.ObjectId | null;
  cancellationReason: string | null;
  statusHistory: IStatusHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const requestItemSchema = new mongoose.Schema<ICollectionRequestItem>(
  {
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WasteCategory",
      required: true,
    },
    categoryNameSnapshot: { type: String, required: true, trim: true },
    categorySlugSnapshot: { type: String, required: true, trim: true },
    unitPricePerKgMinorSnapshot: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: (val: number) => Number.isSafeInteger(val) && val >= 0,
        message: "unitPricePerKgMinorSnapshot must be a non-negative safe integer.",
      },
    },
    estimatedWeightGrams: {
      type: Number,
      required: true,
      min: 10,
      validate: {
        validator: (val: number) => Number.isSafeInteger(val) && val >= 10,
        message: "estimatedWeightGrams must be a safe integer >= 10 grams.",
      },
    },
    estimatedLineFeeMinor: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: (val: number) => Number.isSafeInteger(val) && val >= 0,
        message: "estimatedLineFeeMinor must be a non-negative safe integer.",
      },
    },
    actualWeightGrams: {
      type: Number,
      default: null,
      validate: {
        validator: (val: number | null) =>
          val === null || (Number.isSafeInteger(val) && val >= 0),
        message: "actualWeightGrams must be null or a non-negative safe integer.",
      },
    },
    actualLineFeeMinor: {
      type: Number,
      default: null,
      validate: {
        validator: (val: number | null) =>
          val === null || (Number.isSafeInteger(val) && val >= 0),
        message: "actualLineFeeMinor must be null or a non-negative safe integer.",
      },
    },
    description: { type: String, default: null, trim: true, maxlength: 500 },
    wasteImageUrl: { type: String, default: null, trim: true },
    wasteImagePublicId: { type: String, default: null, trim: true },
    processingStatus: {
      type: String,
      enum: PROCESSING_STATUSES,
      required: true,
      default: "PENDING",
    },
  },
  { _id: false }
);

const statusHistorySchema = new mongoose.Schema<IStatusHistoryEntry>(
  {
    status: { type: String, enum: REQUEST_STATUSES, required: true },
    changedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    changedByRole: { type: String, enum: ROLES, required: true },
    note: { type: String, default: null, trim: true, maxlength: 500 },
    at: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false }
);

const zeroFeeResolutionSchema = new mongoose.Schema<IZeroFeeResolution>(
  {
    decision: { type: String, enum: ZERO_FEE_DECISIONS, required: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    resolvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    resolvedAt: { type: Date, required: true },
  },
  { _id: false }
);

const collectionRequestSchema = new mongoose.Schema<ICollectionRequest>(
  {
    requestNumber: { type: String, required: true, trim: true },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    customerNameSnapshot: { type: String, required: true, trim: true },
    customerEmailSnapshot: { type: String, required: true, trim: true },
    customerPhoneSnapshot: { type: String, default: null, trim: true },
    operatorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    operatorNameSnapshot: { type: String, default: null, trim: true },
    areaId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ServiceArea",
      required: true,
    },
    areaNameSnapshot: { type: String, required: true, trim: true },
    areaCitySnapshot: { type: String, required: true, trim: true },
    pickupAddress: { type: String, required: true, trim: true, maxlength: 300 },
    preferredPickupDate: { type: String, required: true, trim: true },
    preferredTimeSlot: {
      type: String,
      enum: PICKUP_TIME_SLOTS,
      required: true,
    },
    scheduledPickupDate: { type: String, default: null, trim: true },
    scheduledTimeSlot: {
      type: String,
      enum: [...PICKUP_TIME_SLOTS, null],
      default: null,
    },
    instructions: { type: String, default: null, trim: true, maxlength: 500 },
    items: {
      type: [requestItemSchema],
      required: true,
      validate: {
        validator: (items: ICollectionRequestItem[]) => {
          if (items.length < 1) return false;
          const seen = new Set<string>();
          for (const item of items) {
            const key = item.categoryId.toHexString();
            if (seen.has(key)) return false;
            seen.add(key);
          }
          return true;
        },
        message: "Select at least one unique waste category.",
      },
    },
    totalEstimatedWeightGrams: {
      type: Number,
      required: true,
      min: 10,
      validate: {
        validator: (val: number) => Number.isSafeInteger(val) && val >= 10,
        message: "totalEstimatedWeightGrams must be a safe integer >= 10 grams.",
      },
    },
    estimatedFeeMinor: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: (val: number) => Number.isSafeInteger(val) && val >= 0,
        message: "estimatedFeeMinor must be a non-negative safe integer.",
      },
    },
    totalActualWeightGrams: {
      type: Number,
      default: null,
      validate: {
        validator: (val: number | null) =>
          val === null || (Number.isSafeInteger(val) && val >= 0),
        message: "totalActualWeightGrams must be null or a non-negative safe integer.",
      },
    },
    finalFeeMinor: {
      type: Number,
      default: null,
      validate: {
        validator: (val: number | null) =>
          val === null || (Number.isSafeInteger(val) && val >= 0),
        message: "finalFeeMinor must be null or a non-negative safe integer.",
      },
    },
    requestStatus: {
      type: String,
      enum: REQUEST_STATUSES,
      required: true,
      default: "REQUESTED",
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      required: true,
      default: "UNPAID",
    },
    activePaymentTranId: { type: String, default: null, trim: true },
    zeroFeeResolution: { type: zeroFeeResolutionSchema, default: null },
    collectedAt: { type: Date, default: null },
    collectionNotes: { type: String, default: null, trim: true, maxlength: 1000 },
    collectionProofUrl: { type: String, default: null, trim: true },
    collectionProofPublicId: { type: String, default: null, trim: true },
    rejectionReason: { type: String, default: null, trim: true, maxlength: 500 },
    cancelledAt: { type: Date, default: null },
    cancelledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    cancellationReason: { type: String, default: null, trim: true, maxlength: 500 },
    statusHistory: {
      type: [statusHistorySchema],
      required: true,
      default: [],
    },
  },
  {
    // Exact collection name already queried by reference-guard.ts
    collection: "collectionRequests",
    timestamps: true,
  }
);

collectionRequestSchema.index({ requestNumber: 1 }, { unique: true });
collectionRequestSchema.index({ customerId: 1, createdAt: -1 });
collectionRequestSchema.index({ customerId: 1, requestStatus: 1, createdAt: -1 });
collectionRequestSchema.index({
  operatorId: 1,
  requestStatus: 1,
  preferredPickupDate: 1,
});
collectionRequestSchema.index({
  requestStatus: 1,
  paymentStatus: 1,
  createdAt: -1,
});
collectionRequestSchema.index({ "items.categoryId": 1 });
collectionRequestSchema.index({ areaId: 1 });

export const CollectionRequestModel =
  (mongoose.models.CollectionRequest as
    | mongoose.Model<ICollectionRequest>
    | undefined) ??
  mongoose.model<ICollectionRequest>(
    "CollectionRequest",
    collectionRequestSchema
  );
