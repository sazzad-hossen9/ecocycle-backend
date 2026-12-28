import { Types } from "mongoose";
import { z } from "zod";
import {
  PAYMENT_STATUSES,
  PICKUP_TIME_SLOTS,
  REQUEST_STATUSES,
  ZERO_FEE_DECISIONS,
} from "../../lib/statuses.ts";
import {
  getDhakaTodayDateString,
  isValidCalendarDateString,
  kgInputToGrams,
  MAX_ESTIMATED_WEIGHT_GRAMS,
} from "../../lib/weight.ts";

const objectIdString = z
  .string()
  .trim()
  .refine((val) => Types.ObjectId.isValid(val), "Invalid identifier.");

const nonNegativeWeightKgSchema = z
  .union([z.string(), z.number()])
  .transform((val, ctx) => {
    if (typeof val === "number" && !Number.isFinite(val)) {
      ctx.addIssue({
        code: "custom",
        message: "Weight must be a finite number.",
      });
      return z.NEVER;
    }
    const grams = kgInputToGrams(val);
    if (grams === null) {
      ctx.addIssue({
        code: "custom",
        message: "Weight must be 0 or greater with up to 3 decimal places.",
      });
      return z.NEVER;
    }
    if (grams > MAX_ESTIMATED_WEIGHT_GRAMS) {
      ctx.addIssue({
        code: "custom",
        message: "Maximum weight is 10,000 kg per category.",
      });
      return z.NEVER;
    }
    return grams;
  });

const proofPublicIdSchema = z
  .string()
  .trim()
  .regex(
    /^ecocycle\/proofs\/[a-zA-Z0-9_-]+$/,
    "Collection proof public ID must belong to ecocycle/proofs/."
  )
  .nullable()
  .optional();

const proofUrlSchema = z
  .string()
  .trim()
  .refine((val) => {
    try {
      const parsed = new URL(val);
      return parsed.protocol === "https:";
    } catch {
      return false;
    }
  }, "Collection proof URL must be a valid https:// URL.")
  .nullable()
  .optional();

export const operatorListRequestsQuerySchema = z.object({
  page: z.string().optional(),
  pageSize: z.string().optional(),
  search: z.string().trim().max(60).optional(),
  requestStatus: z.enum(REQUEST_STATUSES).optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  sortBy: z.enum(["createdAt", "preferredPickupDate", "scheduledPickupDate"]).optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
});

export const operatorListRecyclingQuerySchema = z.object({
  page: z.string().optional(),
  pageSize: z.string().optional(),
  search: z.string().trim().max(60).optional(),
  queueFilter: z.enum(["ALL", "PENDING", "COMPLETED"]).optional(),
});

// Reuse canonical scheduledPickupDate & scheduledTimeSlot field names (no duplicates)
export const operatorScheduleSchema = z
  .object({
    scheduledPickupDate: z
      .string()
      .trim()
      .refine(
        isValidCalendarDateString,
        "Scheduled pickup date must be a valid YYYY-MM-DD date."
      )
      .refine(
        (dateStr) => dateStr >= getDhakaTodayDateString(),
        "Scheduled pickup date cannot be in the past (Asia/Dhaka)."
      ),
    scheduledTimeSlot: z.enum(PICKUP_TIME_SLOTS),
    note: z
      .string()
      .trim()
      .max(500, "Schedule note must be 500 characters or fewer.")
      .nullable()
      .optional(),
  })
  .strict();

export const operatorCollectSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            categoryId: objectIdString,
            actualWeightKg: nonNegativeWeightKgSchema,
          })
          .strict()
      )
      .min(1, "Provide actual collected weights for all selected categories.")
      .refine((items) => {
        const ids = new Set(items.map((i) => i.categoryId));
        return ids.size === items.length;
      }, "Duplicate categories are not allowed in actual weights."),
    collectionProofUrl: proofUrlSchema,
    collectionProofPublicId: proofPublicIdSchema,
    collectionNotes: z
      .string()
      .trim()
      .max(1000, "Collection notes must be 1000 characters or fewer.")
      .nullable()
      .optional(),
  })
  .strict()
  .refine(
    (data) => {
      const hasUrl = Boolean(data.collectionProofUrl);
      const hasId = Boolean(data.collectionProofPublicId);
      return hasUrl === hasId;
    },
    "Both collectionProofUrl and collectionProofPublicId must be provided together."
  );

export const upsertRecyclingItemSchema = z
  .object({
    recyclableWeightKg: nonNegativeWeightKgSchema,
    nonRecyclableWeightKg: nonNegativeWeightKgSchema,
    recyclingCenterId: objectIdString.nullable().optional(),
    notes: z
      .string()
      .trim()
      .max(500, "Processing notes must be 500 characters or fewer.")
      .nullable()
      .optional(),
  })
  .strict();

export const adminZeroFeeResolutionSchema = z
  .object({
    decision: z.enum(ZERO_FEE_DECISIONS),
    reason: z
      .string()
      .trim()
      .min(5, "Resolution reason must be at least 5 characters.")
      .max(500, "Resolution reason must be 500 characters or fewer."),
  })
  .strict();

export type OperatorScheduleInput = z.infer<typeof operatorScheduleSchema>;
export type OperatorCollectInput = z.infer<typeof operatorCollectSchema>;
export type UpsertRecyclingItemInput = z.infer<typeof upsertRecyclingItemSchema>;
export type AdminZeroFeeResolutionInput = z.infer<
  typeof adminZeroFeeResolutionSchema
>;
