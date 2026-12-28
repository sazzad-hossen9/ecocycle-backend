import { z } from "zod";

const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, "Invalid category ID");

const optionalPhone = z
  .string()
  .trim()
  .min(7, "Phone number looks too short")
  .max(20, "Phone number must be 20 characters or fewer")
  .regex(/^[0-9+\-\s()]+$/, "Phone number contains invalid characters")
  .nullable()
  .optional();

export const createRecyclingCenterSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    city: z.string().trim().min(2).max(80),
    address: z.string().trim().min(5).max(250),
    acceptedCategoryIds: z
      .array(objectIdString)
      .max(50)
      .default([])
      .refine(
        (ids) => new Set(ids.map((i) => i.toLowerCase())).size === ids.length,
        "Duplicate category IDs are not allowed"
      ),
    contactPhone: optionalPhone,
    isActive: z.boolean().default(true),
  })
  .strict();

export const updateRecyclingCenterSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    city: z.string().trim().min(2).max(80).optional(),
    address: z.string().trim().min(5).max(250).optional(),
    acceptedCategoryIds: z
      .array(objectIdString)
      .max(50)
      .refine(
        (ids) => new Set(ids.map((i) => i.toLowerCase())).size === ids.length,
        "Duplicate category IDs are not allowed"
      )
      .optional(),
    contactPhone: optionalPhone,
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) => Object.keys(data).length > 0,
    "At least one field must be provided for update"
  );

export type CreateRecyclingCenterInput = z.infer<
  typeof createRecyclingCenterSchema
>;
export type UpdateRecyclingCenterInput = z.infer<
  typeof updateRecyclingCenterSchema
>;
