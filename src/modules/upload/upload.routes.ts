import { Router } from "express";
import { singleImageUpload } from "../../middleware/upload.ts";
import { verifyJwt } from "../../middleware/verify-jwt.ts";
import uploadController from "./upload.controller.ts";

export const uploadRouter = Router();

uploadRouter.post(
  "/image",
  verifyJwt,
  singleImageUpload,
  uploadController.uploadImage
);
