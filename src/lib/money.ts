/**
 * Exact integer-paisa currency helpers (1 BDT = 100 paisa).
 * Avoids binary floating-point rounding drift.
 */
export function bdtInputToMinor(value: string | number): number | null {
  const raw = typeof value === "number" ? String(value) : value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    return null;
  }

  const [wholePart = "0", fracPart = ""] = raw.split(".");
  const paddedFrac = fracPart.padEnd(2, "0");
  const minor = BigInt(wholePart) * 100n + BigInt(paddedFrac);

  if (minor < 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) {
    return null;
  }

  return Number(minor);
}

export function minorToBdtString(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new Error("amountMinor must be a non-negative safe integer.");
  }
  const whole = Math.floor(amountMinor / 100);
  const frac = String(amountMinor % 100).padStart(2, "0");
  return `${whole}.${frac}`;
}
