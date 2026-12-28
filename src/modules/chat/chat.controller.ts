import type { Request, Response } from "express";
import { isGeminiConfigured } from "../../config/env.ts";
import chatService from "./chat.service.ts";
import type { ChatRequestInput } from "./chat.validation.ts";

const getStatus = (_req: Request, res: Response): void => {
  res.json({ configured: isGeminiConfigured });
};

const postMessage = async (req: Request, res: Response): Promise<void> => {
  const { messages } = req.body as ChatRequestInput;
  const reply = await chatService.generateReply(messages);
  res.json({ message: reply });
};

export default {
  getStatus,
  postMessage,
};
