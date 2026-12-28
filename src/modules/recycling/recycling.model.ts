import mongoose, { type Types } from "mongoose";
import {
  PROCESSING_STATUSES,
  type ProcessingStatus,
} from "../../lib/statuses.ts";

export interface IRecyclingRecord {
  _id: Types.ObjectId;
  requestId: Types.ObjectId;
  categoryId: Types.ObjectId;
  categoryNameSnapshot: string;
  operatorId: Types.ObjectId;
  actualWeightGrams: number;
  recyclableWeightGrams: number;
  nonRecyclableWeightGrams: number;
  recyclingCenterId: Types.ObjectId | null;
  recyclingCenterNameSnapshot: string | null;
  notes: string | null;
  processingStatus: ProcessingStatus;
  processedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const recyclingRecordSchema = new mongoose.Schema<IRecyclingRecord>(
  {
    requestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "CollectionRequest",
      required: true,
    },
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WasteCategory",
      required: true,
    },
    categoryNameSnapshot: { type: String, required: true, trim: true },
    operatorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    actualWeightGrams: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: (val: number) => Number.isSafeInteger(val) && val >= 0,
        message: "actualWeightGrams must be a non-negative safe integer.",
      },
    },
    recyclableWeightGrams: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: (val: number) => Number.isSafeInteger(val) && val >= 0,
        message: "recyclableWeightGrams must be a non-negative safe integer.",
      },
    },
    nonRecyclableWeightGrams: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: (val: number) => Number.isSafeInteger(val) && val >= 0,
        message: "nonRecyclableWeightGrams must be a non-negative safe integer.",
      },
    },
    recyclingCenterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "RecyclingCenter",
      default: null,
    },
    recyclingCenterNameSnapshot: { type: String, default: null, trim: true },
    notes: { type: String, default: null, trim: true, maxlength: 500 },
    processingStatus: {
      type: String,
      enum: PROCESSING_STATUSES,
      required: true,
      default: "PENDING",
    },
    processedAt: { type: Date, default: null },
  },
  {
    // Exact collection name already queried by reference-guard.ts and Customer/Admin summaries
    collection: "recyclingRecords",
    timestamps: true,
  }
);

// Enforce exactly one recycling record per (request, category)
recyclingRecordSchema.index({ requestId: 1, categoryId: 1 }, { unique: true });
recyclingRecordSchema.index({ operatorId: 1, processedAt: -1 });
recyclingRecordSchema.index({ categoryId: 1 });
recyclingRecordSchema.index({ recyclingCenterId: 1 });

export const RecyclingRecordModel =
  (mongoose.models.RecyclingRecord as
    | mongoose.Model<IRecyclingRecord>
    | undefined) ??
  mongoose.model<IRecyclingRecord>("RecyclingRecord", recyclingRecordSchema);
