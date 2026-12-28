import mongoose from "mongoose";
import { BANGLADESH_TIMEZONE } from "./weight.ts";

interface CounterDoc {
  _id: string;
  seq: number;
}

function getDhakaYear(): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: BANGLADESH_TIMEZONE,
    year: "numeric",
  }).format(new Date());
}

/**
 * Race-safe atomic request number generator backed by the MongoDB `counters`
 * collection. Uses `findOneAndUpdate` with `$inc` so concurrent requests always
 * receive unique sequential identifiers (e.g. EC-2026-000001).
 */
export async function generateRequestNumber(): Promise<string> {
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("Database connection is not available.");
  }

  const year = getDhakaYear();
  const counterId = `collectionRequest:${year}`;

  const result = await db
    .collection<CounterDoc>("counters")
    .findOneAndUpdate(
      { _id: counterId },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: "after" }
    );

  const seq = result?.seq;
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 1) {
    throw new Error("Failed to generate sequential request number.");
  }

  return `EC-${year}-${String(seq).padStart(6, "0")}`;
}
