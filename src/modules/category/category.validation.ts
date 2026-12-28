import { z } from "zod";
import { bdtInputToMinor } from "../../lib/money.ts";

const httpsUrlSchema = z
  .string()
  .trim()
  .min(1, "Category image URL is required")
  .refine((val) => {
    try {
      const parsed = new URL(val);
      return parsed.protocol === "https:";
    } catch {
      return false;
    }
  }, "Category image URL must be a valid https:// URL");

const acceptedExamplesSchema = z
  .array(z.string().trim().min(1).max(80))
  .min(1, "Provide at least one accepted waste example")
  .max(20, "Maximum 20 accepted examples allowed");

const pricePerKgMinorSchema = z
  .number()
  .int("Price per kg must be an integer in paisa")
  .min(0, "Price per kg cannot be negative")
  .refine(Number.isSafeInteger, "Price per kg is out of safe range");

export const createCategorySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Category name must be at least 2 characters")
      .max(80, "Category name must be 80 characters or fewer"),
    description: z
      .string()
      .trim()
      .min(10, "Description must be at least 10 characters")
      .max(800, "Description must be 800 characters or fewer"),
    acceptedExamples: acceptedExamplesSchema,
    imageUrl: httpsUrlSchema,
    imagePublicId: z.string().trim().min(1).nullable().optional(),
    pricePerKgMinor: pricePerKgMinorSchema,
    isActive: z.boolean().default(true),
  })
  .strict();

export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().min(10).max(800).optional(),
    acceptedExamples: acceptedExamplesSchema.optional(),
    imageUrl: httpsUrlSchema.optional(),
    imagePublicId: z.string().trim().min(1).nullable().optional(),
    pricePerKgMinor: pricePerKgMinorSchema.optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) => Object.keys(data).length > 0,
    "At least one field must be provided for update"
  );

export { bdtInputToMinor };
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
