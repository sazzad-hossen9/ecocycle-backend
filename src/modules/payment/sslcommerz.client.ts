import { env, sslcommerzGatewayMode } from "../../config/env.ts";
import { bdtInputToMinor, minorToBdtString } from "../../lib/money.ts";
import type { GatewayMode } from "./payment.model.ts";

export interface SslcommerzEndpoints {
  initUrl: string;
  validationUrl: string;
  orderQueryUrl: string;
}

const MODE_ENDPOINTS: Record<GatewayMode, SslcommerzEndpoints> = {
  SANDBOX: {
    initUrl: "https://sandbox.sslcommerz.com/gwprocess/v4/api.php",
    validationUrl:
      "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php",
    orderQueryUrl:
      "https://sandbox.sslcommerz.com/validator/api/merchantTransIDvalidationAPI.php",
  },
  LIVE: {
    initUrl: "https://securepay.sslcommerz.com/gwprocess/v4/api.php",
    validationUrl:
      "https://securepay.sslcommerz.com/validator/api/validationserverAPI.php",
    orderQueryUrl:
      "https://securepay.sslcommerz.com/validator/api/merchantTransIDvalidationAPI.php",
  },
};

/**
 * In-memory test-only override so automated suites and isolated local browser QA
 * can run full HTTP workflows against a local mock SSLCommerz server without
 * touching real money or exposing any env/HTTP override knob.
 */
let testOverride: {
  mode: GatewayMode;
  endpoints: SslcommerzEndpoints;
} | null = null;

export function setSslcommerzTestOverride(
  override: { mode: GatewayMode; endpoints: SslcommerzEndpoints } | null
): void {
  testOverride = override;
}

export function getActiveGatewayMode(): GatewayMode {
  return testOverride?.mode ?? sslcommerzGatewayMode;
}

function getEndpoints(mode: GatewayMode): SslcommerzEndpoints {
  if (testOverride && testOverride.mode === mode) {
    return testOverride.endpoints;
  }
  return MODE_ENDPOINTS[mode];
}

const GATEWAY_TIMEOUT_MS = 15_000;

export type InitSessionResult =
  | {
      kind: "CREATED";
      gatewayPageUrl: string;
      sessionKey: string | null;
    }
  | {
      kind: "FAILED";
      reason: string;
    }
  | {
      kind: "AMBIGUOUS";
      reason: string;
    };

export interface VerifiedGatewayTransaction {
  status: string;
  tranId: string;
  valId: string | null;
  amountMinor: number | null;
  storeAmountMinor: number | null;
  currency: string;
  bankTranId: string | null;
  cardType: string | null;
  cardBrand: string | null;
}

export type GatewayVerifyResult =
  | {
      kind: "VALID";
      tx: VerifiedGatewayTransaction;
    }
  | {
      kind: "FAILED";
      outcome: "FAILED" | "CANCELLED" | "EXPIRED";
      reason: string;
      tranId?: string;
    }
  | {
      kind: "PENDING";
      reason: string;
    }
  | {
      kind: "AMBIGUOUS";
      reason: string;
    };

function parseTx(raw: Record<string, unknown>): VerifiedGatewayTransaction {
  const amountMinor =
    typeof raw.amount === "string" || typeof raw.amount === "number"
      ? bdtInputToMinor(raw.amount)
      : null;
  const storeAmountMinor =
    typeof raw.store_amount === "string" || typeof raw.store_amount === "number"
      ? bdtInputToMinor(raw.store_amount)
      : null;

  return {
    status: String(raw.status ?? "").trim().toUpperCase(),
    tranId: String(raw.tran_id ?? "").trim(),
    valId:
      typeof raw.val_id === "string" && raw.val_id.trim().length > 0
        ? raw.val_id.trim()
        : null,
    amountMinor,
    storeAmountMinor,
    currency: String(raw.currency_type ?? raw.currency ?? "")
      .trim()
      .toUpperCase(),
    bankTranId:
      typeof raw.bank_tran_id === "string" && raw.bank_tran_id.trim().length > 0
        ? raw.bank_tran_id.trim()
        : null,
    cardType:
      typeof raw.card_type === "string" && raw.card_type.trim().length > 0
        ? raw.card_type.trim()
        : null,
    cardBrand:
      typeof raw.card_brand === "string" && raw.card_brand.trim().length > 0
        ? raw.card_brand.trim()
        : null,
  };
}

function classifySingleElement(
  raw: Record<string, unknown>
): GatewayVerifyResult {
  const tx = parseTx(raw);
  if (tx.status === "VALID" || tx.status === "VALIDATED") {
    return { kind: "VALID", tx };
  }
  if (tx.status === "FAILED") {
    return {
      kind: "FAILED",
      outcome: "FAILED",
      reason: String(raw.error ?? raw.failedreason ?? "Gateway reported FAILED.").slice(0, 300),
      tranId: tx.tranId || undefined,
    };
  }
  if (tx.status === "INVALID_TRANSACTION") {
    // INVALID_TRANSACTION can result from a forged/invalid val_id or propagation lag;
    // never let it flip a PENDING payment to FAILED on its own.
    return {
      kind: "AMBIGUOUS",
      reason: String(raw.error ?? raw.failedreason ?? "Gateway reported INVALID_TRANSACTION.").slice(0, 300),
    };
  }
  if (tx.status === "CANCELLED") {
    return {
      kind: "FAILED",
      outcome: "CANCELLED",
      reason: "Customer cancelled payment at gateway.",
      tranId: tx.tranId || undefined,
    };
  }
  if (tx.status === "EXPIRED") {
    return {
      kind: "FAILED",
      outcome: "EXPIRED",
      reason: "Gateway reported session expired.",
      tranId: tx.tranId || undefined,
    };
  }
  if (tx.status === "PENDING" || tx.status === "UNATTEMPTED" || tx.status === "PROCESSING") {
    return {
      kind: "PENDING",
      reason: `Gateway reports status ${tx.status || "PENDING"}.`,
    };
  }
  return {
    kind: "AMBIGUOUS",
    reason: `Unrecognized gateway status: ${tx.status || "EMPTY"}.`,
  };
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit
): Promise<{ ok: true; status: number; data: Record<string, unknown> } | { ok: false; reason: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GATEWAY_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (res.status >= 500) {
      return { ok: false, reason: `Gateway HTTP ${res.status}` };
    }
    const data = (await res.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!data || typeof data !== "object") {
      return { ok: false, reason: "Gateway returned non-JSON response." };
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "Gateway request timed out."
        : "Gateway network error.";
    return { ok: false, reason: msg };
  } finally {
    clearTimeout(timer);
  }
}

export async function initiateSslcommerzSession(params: {
  mode: GatewayMode;
  tranId: string;
  amountMinor: number;
  requestNumber: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  pickupAddress: string;
  areaCity: string;
}): Promise<InitSessionResult> {
  const endpoints = getEndpoints(params.mode);
  const baseCallback = `${env.SERVER_HOST_URL.replace(/\/+$/, "")}/api/v1/payments/sslcommerz`;

  const body = new URLSearchParams({
    store_id: env.SSLCOMMERZ_STORE_ID,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
    total_amount: minorToBdtString(params.amountMinor),
    currency: "BDT",
    tran_id: params.tranId,
    success_url: `${baseCallback}/success`,
    fail_url: `${baseCallback}/fail`,
    cancel_url: `${baseCallback}/cancel`,
    ipn_url: `${baseCallback}/ipn`,
    shipping_method: "NO",
    product_name: `EcoCycle Waste Collection (${params.requestNumber})`,
    product_category: "Waste Collection",
    product_profile: "general",
    cus_name: params.customerName,
    cus_email: params.customerEmail,
    cus_add1: params.pickupAddress,
    cus_city: params.areaCity,
    cus_country: "Bangladesh",
    cus_phone: params.customerPhone || "01700000000",
  });

  const result = await fetchJsonWithTimeout(endpoints.initUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  if (!result.ok) {
    // Mandatory rule: timeout / ambiguous init MUST remain PENDING.
    return { kind: "AMBIGUOUS", reason: result.reason };
  }

  const status = String(result.data.status ?? "").trim().toUpperCase();
  const gatewayPageUrl =
    typeof result.data.GatewayPageURL === "string"
      ? result.data.GatewayPageURL.trim()
      : "";
  const sessionKey =
    typeof result.data.sessionkey === "string" &&
    result.data.sessionkey.trim().length > 0
      ? result.data.sessionkey.trim()
      : null;

  const isAllowedGatewayUrl = (rawUrl: string): boolean => {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === "https:") return true;
      return Boolean(
        testOverride &&
          testOverride.mode === params.mode &&
          parsed.protocol === "http:" &&
          (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
      );
    } catch {
      return false;
    }
  };

  if (status === "SUCCESS" && isAllowedGatewayUrl(gatewayPageUrl)) {
    return { kind: "CREATED", gatewayPageUrl, sessionKey };
  }

  if (status === "FAILED") {
    const failedReason = String(
      result.data.failedreason ?? "SSLCommerz rejected session initiation."
    ).slice(0, 300);
    return { kind: "FAILED", reason: failedReason };
  }

  return {
    kind: "AMBIGUOUS",
    reason: `Unexpected SSLCommerz init status: ${status || "EMPTY"}.`,
  };
}

export async function validateByValId(
  mode: GatewayMode,
  valId: string
): Promise<GatewayVerifyResult> {
  const endpoints = getEndpoints(mode);
  const qs = new URLSearchParams({
    val_id: valId,
    store_id: env.SSLCOMMERZ_STORE_ID,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
    format: "json",
  });

  const result = await fetchJsonWithTimeout(
    `${endpoints.validationUrl}?${qs.toString()}`,
    { method: "GET" }
  );

  if (!result.ok) {
    return { kind: "AMBIGUOUS", reason: result.reason };
  }

  return classifySingleElement(result.data);
}

export async function queryByTranId(
  mode: GatewayMode,
  tranId: string
): Promise<GatewayVerifyResult> {
  const endpoints = getEndpoints(mode);
  const qs = new URLSearchParams({
    tran_id: tranId,
    store_id: env.SSLCOMMERZ_STORE_ID,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
    format: "json",
  });

  const result = await fetchJsonWithTimeout(
    `${endpoints.orderQueryUrl}?${qs.toString()}`,
    { method: "GET" }
  );

  if (!result.ok) {
    return { kind: "AMBIGUOUS", reason: result.reason };
  }

  const elements = Array.isArray(result.data.element)
    ? (result.data.element as Record<string, unknown>[])
    : null;

  if (elements && elements.length > 0) {
    // Prefer any VALID/VALIDATED element first so a genuine charge is never masked.
    for (const el of elements) {
      const classified = classifySingleElement(el);
      if (classified.kind === "VALID") {
        return classified;
      }
    }
    return classifySingleElement(elements[0]!);
  }

  // Fallback if gateway returns flat object instead of `element[]`
  if (typeof result.data.status === "string" && result.data.status.trim()) {
    return classifySingleElement(result.data);
  }

  return {
    kind: "AMBIGUOUS",
    reason: "Gateway order query returned no transaction element.",
  };
}
