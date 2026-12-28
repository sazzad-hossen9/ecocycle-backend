import { Readable } from "node:stream";
import type { UploadApiResponse } from "cloudinary";
import { getCloudinary } from "../../config/cloudinary.ts";
import { env } from "../../config/env.ts";
import { AppError } from "../../lib/http-error.ts";
import { hasValidImageMagicBytes } from "../../middleware/upload.ts";
import type { UploadFolder } from "./upload.validation.ts";

export interface UploadedImageResult {
  url: string;
  publicId: string;
  width: number;
  height: number;
  format: string;
}

const uploadImageBuffer = async (
  file: Express.Multer.File,
  folder: UploadFolder
): Promise<UploadedImageResult> => {
  if (!hasValidImageMagicBytes(file.buffer, file.mimetype)) {
    throw new AppError(
      400,
      "INVALID_IMAGE_CONTENT",
      "File content does not match a valid JPEG, PNG, or WebP image."
    );
  }

  const cloudinary = getCloudinary();
  if (!cloudinary) {
    throw new AppError(
      503,
      "UPLOAD_UNAVAILABLE",
      "Image upload service is not configured yet."
    );
  }

  const result = await new Promise<UploadApiResponse>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: `ecocycle/${folder}`,
        resource_type: "image",
        allowed_formats: ["jpg", "jpeg", "png", "webp"],
        transformation: [{ quality: "auto", fetch_format: "auto" }],
      },
      (error, uploadResult) => {
        if (error || !uploadResult) {
          reject(error ?? new Error("Cloudinary upload returned no result."));
          return;
        }
        resolve(uploadResult);
      }
    );

    Readable.from(file.buffer).pipe(stream);
  });

  return {
    url: result.secure_url,
    publicId: result.public_id,
    width: result.width,
    height: result.height,
    format: result.format,
  };
};

const deleteCloudinaryImage = async (publicId: string): Promise<boolean> => {
  const cloudinary = getCloudinary();
  if (!cloudinary || !publicId.startsWith("ecocycle/")) {
    return false;
  }

  try {
    const res = await cloudinary.uploader.destroy(publicId, {
      resource_type: "image",
    });
    return res.result === "ok";
  } catch (error) {
    console.warn("Best-effort Cloudinary cleanup failed:", publicId, error);
    return false;
  }
};

const PROOF_PUBLIC_ID_REGEX = /^ecocycle\/proofs\/[a-zA-Z0-9_-]+$/;

/**
 * Strictly verifies that a collection proof asset belongs to this EcoCycle
 * Cloudinary account under `ecocycle/proofs/` and actually exists remotely.
 * Rejects arbitrary external URLs, traversal attempts, and unverified IDs.
 */
const verifyUploadedProofAsset = async (
  clientUrl: string,
  publicId: string
): Promise<{ url: string; publicId: string }> => {
  if (
    !PROOF_PUBLIC_ID_REGEX.test(publicId) ||
    publicId.includes("..") ||
    publicId.includes("//")
  ) {
    throw new AppError(
      400,
      "INVALID_PROOF_ASSET",
      "Collection proof public ID must belong to ecocycle/proofs/."
    );
  }

  const cloudName = env.CLOUDINARY_CLOUD_NAME?.trim();
  const cloudinary = getCloudinary();
  if (!cloudinary || !cloudName) {
    throw new AppError(
      503,
      "UPLOAD_UNAVAILABLE",
      "Cloudinary verification service is not configured."
    );
  }

  const expectedPrefix = `https://res.cloudinary.com/${cloudName}/image/upload/`;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(clientUrl);
  } catch {
    throw new AppError(
      400,
      "INVALID_PROOF_ASSET",
      "Collection proof URL is invalid."
    );
  }

  if (
    parsedUrl.protocol !== "https:" ||
    !parsedUrl.href.startsWith(expectedPrefix) ||
    !parsedUrl.pathname.includes(`/${publicId}`)
  ) {
    throw new AppError(
      400,
      "INVALID_PROOF_ASSET",
      "Collection proof URL does not match the authorized EcoCycle upload location."
    );
  }

  try {
    const resource = (await cloudinary.api.resource(publicId, {
      resource_type: "image",
    })) as { public_id?: string; secure_url?: string };

    if (
      resource.public_id !== publicId ||
      typeof resource.secure_url !== "string" ||
      !resource.secure_url.startsWith(expectedPrefix)
    ) {
      throw new AppError(
        400,
        "INVALID_PROOF_ASSET",
        "Collection proof asset failed verification."
      );
    }

    return {
      url: resource.secure_url,
      publicId: resource.public_id,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(
      400,
      "INVALID_PROOF_ASSET",
      "Collection proof image was not found in EcoCycle uploads."
    );
  }
};

export default {
  uploadImageBuffer,
  deleteCloudinaryImage,
  verifyUploadedProofAsset,
};
