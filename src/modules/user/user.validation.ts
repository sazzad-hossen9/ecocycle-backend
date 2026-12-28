import { z } from "zod";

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
  }, "Profile image URL must be a valid https:// URL")
  .nullable()
  .optional();

export const updateProfileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Name must be at least 2 characters")
      .max(100, "Name must be 100 characters or fewer")
      .optional(),
    phone: z
      .string()
      .trim()
      .min(7, "Phone number looks too short")
      .max(20, "Phone number must be 20 characters or fewer")
      .regex(/^[0-9+\-\s()]+$/, "Phone number contains invalid characters")
      .nullable()
      .optional(),
    image: optionalHttpsImageUrl,
  })
  .strict()
  .refine(
    (data) =>
      data.name !== undefined ||
      data.phone !== undefined ||
      data.image !== undefined,
    "At least one profile field must be provided"
  );

export const createOperatorSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Full name must be at least 2 characters")
      .max(100, "Full name must be 100 characters or fewer"),
    email: z.string().trim().toLowerCase().email("Valid email is required"),
    phone: z
      .string()
      .trim()
      .min(7, "Phone number is required")
      .max(20, "Phone number must be 20 characters or fewer")
      .regex(/^[0-9+\-\s()]+$/, "Phone number contains invalid characters"),
    password: z
      .string()
      .min(8, "Temporary password must be at least 8 characters")
      .max(128, "Temporary password must be 128 characters or fewer"),
  })
  .strict();

export const updateOperatorSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Full name must be at least 2 characters")
      .max(100, "Full name must be 100 characters or fewer")
      .optional(),
    phone: z
      .string()
      .trim()
      .min(7, "Phone number looks too short")
      .max(20, "Phone number must be 20 characters or fewer")
      .regex(/^[0-9+\-\s()]+$/, "Phone number contains invalid characters")
      .nullable()
      .optional(),
    image: optionalHttpsImageUrl,
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) => Object.keys(data).length > 0,
    "At least one Operator field must be provided"
  );

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type CreateOperatorInput = z.infer<typeof createOperatorSchema>;
export type UpdateOperatorInput = z.infer<typeof updateOperatorSchema>;
