import { AppError } from "../../lib/http-error.ts";
import { minorToBdtString } from "../../lib/money.ts";
// Strict privacy wall: chat ONLY reads public active catalog collections.
// NEVER import User, Request, Payment, RecyclingRecord, or Notification models.
import areaRepository from "../area/area.repository.ts";
import categoryRepository from "../category/category.repository.ts";
import { getGeminiClient } from "./gemini.ts";
import type { ChatMessage } from "./chat.validation.ts";

async function buildSystemInstruction(): Promise<string> {
  const [categories, areas] = await Promise.all([
    categoryRepository.findPublicActive(),
    areaRepository.findPublicActive(),
  ]);

  const categoryLines =
    categories.length > 0
      ? categories
          .map(
            (c) =>
              `- ${c.name}: ${c.description} | Accepted: ${c.acceptedExamples.join(", ")} | Collection fee charged to customer: BDT ${minorToBdtString(c.pricePerKgMinor)}/kg`
          )
          .join("\n")
      : "- No active waste categories are currently published by the Admin.";

  const areaLines =
    areas.length > 0
      ? areas.map((a) => `- ${a.name}, ${a.city}`).join("\n")
      : "- No active service areas are currently published by the Admin.";

  return [
    "You are EcoCycle Assistant, a helpful, concise waste management and recycling guide for the EcoCycle Smart Waste Collection & Recycling Platform.",
    "",
    "What you can help with:",
    "- Explain waste categories and suggest the best matching active EcoCycle category based on items the user describes.",
    "- Explain how plastic, paper, glass, and metal are recycled and how households can rinse, sort, and prepare them.",
    "- Explain which waste types and service areas EcoCycle currently accepts based ONLY on the active public catalog below.",
    "- Explain the EcoCycle collection workflow step by step: (1) Customer submits a pickup request with categories, estimated weight, address, and preferred date, (2) Admin reviews, approves, and assigns an Operator, (3) Operator confirms pickup schedule and collects waste recording actual weight, (4) Backend calculates the final fee from actual collected weight and saved unit price per kg, (5) Customer pays securely via SSLCommerz, (6) Operator sorts waste into recyclable and non-recyclable quantities and marks the request completed.",
    "- Offer practical waste reduction, reuse, and composting tips.",
    "",
    "Strict privacy & accuracy rules (NEVER violate):",
    "- You have NO access to any user accounts, collection requests, request numbers, payment records, transactions, recycling records, or platform statistics.",
    "- NEVER invent, guess, estimate, or fabricate collection records, payment statuses, transaction IDs, user counts, collected tonnage, or live statistics.",
    "- If asked about personal orders, pickups, payments, invoices, or account details, politely direct the user to sign in and check /dashboard/requests or /dashboard/payments.",
    "- If asked about Admin/Operator internal data, politely decline.",
    "- Do NOT invent waste categories, prices, or service areas outside the list below. Any listed amount is a collection fee charged to the customer per kg collected (never say EcoCycle pays the customer).",
    "- Keep answers concise, friendly, accurate, and easy to scan using short paragraphs or bullet points.",
    "",
    "Active public EcoCycle waste categories:",
    categoryLines,
    "",
    "Active public EcoCycle service areas:",
    areaLines,
  ].join("\n");
}

const generateReply = async (messages: ChatMessage[]): Promise<string> => {
  const gemini = getGeminiClient();
  if (!gemini) {
    throw new AppError(
      503,
      "AI_UNAVAILABLE",
      "The EcoCycle AI Assistant is not configured yet. Please try again later."
    );
  }

  const systemInstruction = await buildSystemInstruction();

  const contents = messages.map((msg) => ({
    role: msg.role,
    parts: [{ text: msg.content }],
  }));

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25_000);

  try {
    const response = await gemini.ai.models.generateContent({
      model: gemini.model,
      contents,
      config: {
        systemInstruction,
        temperature: 0.4,
        // Generous ceiling so thinking-capable models do not exhaust tokens before answering.
        maxOutputTokens: 1200,
        abortSignal: controller.signal,
      },
    });

    const reply = response.text?.trim();
    if (!reply) {
      throw new AppError(
        502,
        "AI_EMPTY_RESPONSE",
        "The assistant returned an empty response. Please try rephrasing your question."
      );
    }

    return reply;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (
      controller.signal.aborted ||
      (error instanceof Error && error.name === "AbortError")
    ) {
      console.error("Gemini API error: request timed out after 25s");
      throw new AppError(
        504,
        "AI_TIMEOUT",
        "The AI assistant took too long to respond. Please try again."
      );
    }
    const status =
      typeof error === "object" && error !== null && "status" in error
        ? Number((error as { status?: unknown }).status)
        : 0;
    console.error(
      "Gemini API error:",
      error instanceof Error ? error.name : "UnknownError",
      status ? `status=${status}` : ""
    );
    if (status === 429) {
      throw new AppError(
        429,
        "AI_RATE_LIMITED",
        "The AI assistant is busy right now. Please wait a moment and try again."
      );
    }
    if (status === 503) {
      throw new AppError(
        503,
        "AI_TEMPORARILY_UNAVAILABLE",
        "The AI service is temporarily at capacity. Please try again in a moment."
      );
    }
    throw new AppError(
      502,
      "AI_UPSTREAM_ERROR",
      "The EcoCycle AI Assistant is temporarily unavailable. Please try again."
    );
  } finally {
    clearTimeout(timeoutId);
  }
};

export default {
  generateReply,
};
