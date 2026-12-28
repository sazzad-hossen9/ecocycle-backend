import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { sendError } from "../lib/http-error.ts";

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype)) {
      cb(
        new multer.MulterError(
          "LIMIT_UNEXPECTED_FILE",
          "Only JPEG, PNG, and WebP images are allowed."
        )
      );
      return;
    }
    cb(null, true);
  },
});

export function hasValidImageMagicBytes(
  buffer: Buffer,
  mimetype: string
): boolean {
  if (buffer.length < 12) return false;

  if (mimetype === "image/jpeg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  if (mimetype === "image/png") {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }

  if (mimetype === "image/webp") {
    return (
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }

  return false;
}

export function singleImageUpload(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  upload.single("image")(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }

    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        sendError(
          res,
          400,
          "FILE_TOO_LARGE",
          "Image size must be 5 MB or smaller."
        );
        return;
      }
      sendError(
        res,
        400,
        "INVALID_IMAGE",
        "Only a single JPEG, PNG, or WebP image under the 'image' field is allowed."
      );
      return;
    }

    sendError(res, 400, "UPLOAD_ERROR", "Could not process the uploaded file.");
  });
}
