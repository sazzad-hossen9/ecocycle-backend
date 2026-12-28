import { Types } from "mongoose";
import { z } from "zod";
import {
  PAYMENT_STATUSES,
  PICKUP_TIME_SLOTS,
  REQUEST_STATUSES,
} from "../../lib/statuses.ts";
import {
  getDhakaTodayDateString,
  isValidCalendarDateString,
  kgInputToGrams,
  MAX_ESTIMATED_WEIGHT_GRAMS,
  MIN_ESTIMATED_WEIGHT_GRAMS,
} from "../../lib/weight.ts";

const objectIdString = z
  .string()
  .trim()
  .refine((val) => Types.ObjectId.isValid(val), "Invalid identifier.");

const estimatedWeightKgSchema = z
  .union([z.string(), z.number()])
  .transform((val, ctx) => {
    if (typeof val === "number" && !Number.isFinite(val)) {
      ctx.addIssue({
        code: "custom",
        message: "Estimated weight must be a finite number.",
      });
      return z.NEVER;
    }
    const grams = kgInputToGrams(val);
    if (grams === null) {
      ctx.addIssue({
        code: "custom",
        message:
          "Estimated weight must be a positive number with up to 3 decimal places.",
      });
      return z.NEVER;
    }
    if (grams < MIN_ESTIMATED_WEIGHT_GRAMS) {
      ctx.addIssue({
        code: "custom",
        message: "Minimum estimated weight is 0.01 kg per category.",
      });
      return z.NEVER;
    }
    if (grams > MAX_ESTIMATED_WEIGHT_GRAMS) {
      ctx.addIssue({
        code: "custom",
        message: "Maximum estimated weight is 10,000 kg per category.",
      });
      return z.NEVER;
    }
    return grams;
  });

const optionalHttpsImageUrl = z
  .string()
  .trim()
  .refine((val) => {
    try {
      const parsed = new URL(val);
      return parsed.protocol === "https:";
    } catch {
      return false;
    }
  }, "Waste image URL must be a valid https:// URL.")
  .nullable()
  .optional();

const optionalWasteImagePublicId = z
  .string()
  .trim()
  .min(1)
  .refine(
    (val) => val.startsWith("ecocycle/waste/") && !val.includes(".."),
    "Invalid waste image publicId."
  )
  .nullable()
  .optional();

const createRequestItemSchema = z
  .object({
    categoryId: objectIdString,
    estimatedWeightKg: estimatedWeightKgSchema,
    description: z
      .string()
      .trim()
      .max(500, "Item description must be 500 characters or fewer.")
      .nullable()
      .optional(),
    wasteImageUrl: optionalHttpsImageUrl,
    wasteImagePublicId: optionalWasteImagePublicId,
  })
  .strict();

export const createRequestSchema = z
  .object({
    items: z
      .array(createRequestItemSchema)
      .min(1, "Select at least one waste category.")
      .max(20, "You can include up to 20 categories per request.")
      .refine((items) => {
        const ids = new Set(items.map((item) => item.categoryId));
        return ids.size === items.length;
      }, "Each waste category can only be selected once per request."),
    areaId: objectIdString,
    pickupAddress: z
      .string()
      .trim()
      .min(5, "Pickup address must be at least 5 characters.")
      .max(300, "Pickup address must be 300 characters or fewer."),
    preferredPickupDate: z
      .string()
      .trim()
      .refine(
        isValidCalendarDateString,
        "Preferred pickup date must be a valid YYYY-MM-DD date."
      )
      .refine(
        (dateStr) => dateStr >= getDhakaTodayDateString(),
        "Preferred pickup date cannot be in the past (Asia/Dhaka)."
      ),
    preferredTimeSlot: z.enum(PICKUP_TIME_SLOTS),
    instructions: z
      .string()
      .trim()
      .max(500, "Additional instructions must be 500 characters or fewer.")
      .nullable()
      .optional(),
  })
  .strict();

export const cancelRequestSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .max(500, "Cancellation reason must be 500 characters or fewer.")
      .nullable()
      .optional(),
  })
  .strict();

export const listMyRequestsQuerySchema = z.object({
  page: z.string().optional(),
  pageSize: z.string().optional(),
  search: z.string().trim().max(60).optional(),
  requestStatus: z.enum(REQUEST_STATUSES).optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  sortBy: z.enum(["createdAt", "preferredPickupDate"]).optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
});

// Phase 5 — Admin request management schemas (strict: reject status/price/payment injection)
export const listAdminRequestsQuerySchema = listMyRequestsQuerySchema;

export const adminApproveRequestSchema = z
  .object({
    operatorId: objectIdString,
    note: z
      .string()
      .trim()
      .max(500, "Approval note must be 500 characters or fewer.")
      .nullable()
      .optional(),
  })
  .strict();

export const adminRejectRequestSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(5, "Rejection reason must be at least 5 characters.")
      .max(500, "Rejection reason must be 500 characters or fewer."),
  })
  .strict();

export const adminReassignRequestSchema = z
  .object({
    operatorId: objectIdString,
    reason: z
      .string()
      .trim()
      .max(500, "Reassignment reason must be 500 characters or fewer.")
      .nullable()
      .optional(),
  })
  .strict();

export const adminCancelRequestSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .max(500, "Cancellation reason must be 500 characters or fewer.")
      .nullable()
      .optional(),
  })
  .strict();

export type CreateRequestInput = z.infer<typeof createRequestSchema>;
export type CancelRequestInput = z.infer<typeof cancelRequestSchema>;
export type AdminApproveRequestInput = z.infer<typeof adminApproveRequestSchema>;
export type AdminRejectRequestInput = z.infer<typeof adminRejectRequestSchema>;
export type AdminReassignRequestInput = z.infer<typeof adminReassignRequestSchema>;
export type AdminCancelRequestInput = z.infer<typeof adminCancelRequestSchema>;
