import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { sendError } from "../../lib/http-error.ts";
import { validateRequest } from "../../middleware/validate.ts";
import chatController from "./chat.controller.ts";
import { chatRequestSchema } from "./chat.validation.ts";

const chatRateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minutes
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (_req, res) => {
    sendError(
      res,
      429,
      "RATE_LIMITED",
      "Too many assistant messages. Please wait a few minutes before trying again."
    );
  },
});

export const chatRouter = Router();

chatRouter.get("/status", chatController.getStatus);
chatRouter.post(
  "/chat",
  chatRateLimiter,
  validateRequest(chatRequestSchema),
  chatController.postMessage
);
