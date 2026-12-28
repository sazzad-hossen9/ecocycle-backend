import { z } from "zod";

export const UPLOAD_FOLDERS = [
  "categories",
  "profiles",
  "waste",
  "proofs",
] as const;

export type UploadFolder = (typeof UPLOAD_FOLDERS)[number];

export const uploadImageBodySchema = z
  .object({
    folder: z.enum(UPLOAD_FOLDERS).default("categories"),
  })
  .strict();

export const deleteImageBodySchema = z
  .object({
    publicId: z
      .string()
      .trim()
      .min(1, "publicId is required")
      .refine(
        (val) => val.startsWith("ecocycle/") && !val.includes(".."),
        "Invalid Cloudinary publicId"
      ),
  })
  .strict();
