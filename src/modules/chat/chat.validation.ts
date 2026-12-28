import { z } from "zod";

export const chatMessageSchema = z
  .object({
    role: z.enum(["user", "model"]),
    content: z
      .string()
      .trim()
      .min(1, "Message cannot be empty.")
      .max(1500, "Message must be 1500 characters or fewer."),
  })
  .strict();

export const chatRequestSchema = z
  .object({
    messages: z
      .array(chatMessageSchema)
      .min(1, "Send at least one message.")
      .max(20, "Conversation history is limited to 20 messages per request.")
      .refine(
        (messages) => messages[messages.length - 1]?.role === "user",
        "The latest message must be from the user."
      ),
  })
  .strict();

export type ChatMessage = z.infer<typeof chatMessageSchema>;
export type ChatRequestInput = z.infer<typeof chatRequestSchema>;
