import { GoogleGenAI } from "@google/genai";
import { env, isGeminiConfigured } from "../../config/env.ts";

let client: GoogleGenAI | null = null;

export function getGeminiClient(): { ai: GoogleGenAI; model: string } | null {
  if (!isGeminiConfigured || !env.GEMINI_API_KEY || !env.GEMINI_AI_MODEL) {
    return null;
  }

  if (!client) {
    client = new GoogleGenAI({
      apiKey: env.GEMINI_API_KEY,
      // Bound SDK retries so transient 503s never stall browser requests for 60s+.
      httpOptions: {
        retryOptions: {
          attempts: 2,
          initialDelay: 0.5,
          maxDelay: 2,
        },
      },
    });
  }

  return { ai: client, model: env.GEMINI_AI_MODEL };
}
