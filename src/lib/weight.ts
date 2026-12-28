/**
 * Canonical integer-gram weight helpers (1 kg = 1000 grams) and exact
 * integer-paisa fee math using BigInt to avoid binary floating-point drift.
 */

export const MIN_ESTIMATED_WEIGHT_GRAMS = 10; // 0.01 kg
export const MAX_ESTIMATED_WEIGHT_GRAMS = 10_000_000; // 10,000 kg

export const BANGLADESH_TIMEZONE = "Asia/Dhaka";

/**
 * Converts a validated kg string or number (max 3 decimal places, non-negative)
 * into exact integer grams. Returns null on invalid format, negative, non-finite,
 * or unsafe integer results.
 */
export function kgInputToGrams(value: string | number): number | null {
  const raw = typeof value === "number" ? String(value) : value.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(raw)) {
    return null;
  }

  const [wholePart = "0", fracPart = ""] = raw.split(".");
  const paddedFrac = fracPart.padEnd(3, "0");
  const grams = BigInt(wholePart) * 1000n + BigInt(paddedFrac);

  if (grams < 0n || grams > BigInt(Number.MAX_SAFE_INTEGER)) {
    return null;
  }

  return Number(grams);
}

/**
 * Formats integer grams into a clean decimal kg string (strips redundant trailing
 * zeros while preserving up to 3 decimal places when needed).
 */
export function gramsToKgString(grams: number): string {
  if (!Number.isSafeInteger(grams) || grams < 0) {
    throw new Error("grams must be a non-negative safe integer.");
  }
  const whole = Math.floor(grams / 1000);
  const frac = String(grams % 1000).padStart(3, "0").replace(/0+$/, "");
  return frac.length > 0 ? `${whole}.${frac}` : String(whole);
}

/**
 * Exact half-up integer-paisa calculation from integer grams and unit price per kg (paisa).
 * Formula: round_half_up((grams * unitPricePerKgMinor) / 1000)
 */
export function calculateLineFeeMinor(
  grams: number,
  unitPricePerKgMinor: number
): number {
  if (!Number.isSafeInteger(grams) || grams < 0) {
    throw new Error("grams must be a non-negative safe integer.");
  }
  if (!Number.isSafeInteger(unitPricePerKgMinor) || unitPricePerKgMinor < 0) {
    throw new Error("unitPricePerKgMinor must be a non-negative safe integer.");
  }

  const result =
    (BigInt(grams) * BigInt(unitPricePerKgMinor) + 500n) / 1000n;

  if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Calculated line fee exceeds safe integer bounds.");
  }

  return Number(result);
}

export function sumSafeIntegers(values: number[]): number {
  let total = 0n;
  for (const val of values) {
    if (!Number.isSafeInteger(val) || val < 0) {
      throw new Error("Values to sum must be non-negative safe integers.");
    }
    total += BigInt(val);
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("Sum exceeds safe integer bounds.");
    }
  }
  return Number(total);
}

/**
 * Returns today's calendar date in Bangladesh (Asia/Dhaka, UTC+06:00) as YYYY-MM-DD.
 */
export function getDhakaTodayDateString(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BANGLADESH_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * Validates that a string is a real Gregorian calendar date formatted YYYY-MM-DD
 * (rejecting dates such as 2026-02-31).
 */
export function isValidCalendarDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [yStr, mStr, dStr] = value.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}
