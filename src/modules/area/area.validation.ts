import { z } from "zod";

export const createAreaSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Area name must be at least 2 characters")
      .max(80, "Area name must be 80 characters or fewer"),
    city: z
      .string()
      .trim()
      .min(2, "City or district must be at least 2 characters")
      .max(80, "City or district must be 80 characters or fewer"),
    description: z
      .string()
      .trim()
      .min(5, "Description must be at least 5 characters")
      .max(500, "Description must be 500 characters or fewer"),
    isActive: z.boolean().default(true),
  })
  .strict();

export const updateAreaSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    city: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().min(5).max(500).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) => Object.keys(data).length > 0,
    "At least one field must be provided for update"
  );

export type CreateAreaInput = z.infer<typeof createAreaSchema>;
export type UpdateAreaInput = z.infer<typeof updateAreaSchema>;
