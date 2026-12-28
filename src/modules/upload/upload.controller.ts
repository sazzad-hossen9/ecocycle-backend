import type { Request, Response } from "express";
import { sendError } from "../../lib/http-error.ts";
import uploadService from "./upload.service.ts";
import {
  uploadImageBodySchema,
  type UploadFolder,
} from "./upload.validation.ts";

const uploadImage = async (req: Request, res: Response): Promise<void> => {
  if (!req.file) {
    sendError(
      res,
      400,
      "MISSING_IMAGE",
      "Attach a JPEG, PNG, or WebP file under the 'image' field."
    );
    return;
  }

  const parsedBody = uploadImageBodySchema.safeParse(req.body ?? {});
  if (!parsedBody.success) {
    sendError(res, 400, "VALIDATION_ERROR", "Invalid upload folder.");
    return;
  }

  const folder: UploadFolder = parsedBody.data.folder;

  // Only Admin can upload waste category images.
  if (folder === "categories" && req.user?.role !== "ADMIN") {
    sendError(
      res,
      403,
      "FORBIDDEN",
      "Only Admin can upload waste category images."
    );
    return;
  }

  // Only Operator or Admin can upload collection proof images.
  if (
    folder === "proofs" &&
    req.user?.role !== "OPERATOR" &&
    req.user?.role !== "ADMIN"
  ) {
    sendError(
      res,
      403,
      "FORBIDDEN",
      "Customers cannot upload collection proof images."
    );
    return;
  }

  const image = await uploadService.uploadImageBuffer(req.file, folder);
  res.status(201).json({ image });
};

export default {
  uploadImage,
};
