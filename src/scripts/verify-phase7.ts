import assert from "node:assert/strict";
import http from "node:http";
import { Types } from "mongoose";
import { createApp } from "../app.ts";
import {
  connectToDatabase,
  disconnectFromDatabase,
  sanitizeErrorMessage,
} from "../config/db.ts";
import { initAuth } from "../lib/auth.ts";
import { getDhakaTodayDateString } from "../lib/weight.ts";
import { ServiceAreaModel } from "../modules/area/area.model.ts";
import { WasteCategoryModel } from "../modules/category/category.model.ts";
import { CollectionRequestModel } from "../modules/collection-request/collection-request.model.ts";
import { PaymentModel } from "../modules/payment/payment.model.ts";
import { setSslcommerzTestOverride } from "../modules/payment/sslcommerz.client.ts";
import { UserModel } from "../modules/user/user.model.ts";

interface MockBehavior {
  init?: "SUCCESS" | "FAILED" | "HTTP_503" | "NON_JSON";
  txByTranId: Map<
    string,
    {
      status: string;
      amount: string;
      currency: string;
      val_id?: string;
      card_type?: string;
      bank_tran_id?: string;
      httpStatus?: number;
    }
  >;
}

async function startMockSslcommerz(behavior: MockBehavior) {
  let mockPort = 0;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${mockPort}`);

    if (url.pathname === "/gwprocess/v4/api.php" && req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
      const tranId = form.get("tran_id") ?? "";

      if (behavior.init === "HTTP_503") {
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ERROR" }));
        return;
      }
      if (behavior.init === "NON_JSON") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<html>gateway hiccup</html>");
        return;
      }
      if (behavior.init === "FAILED") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "FAILED", failedreason: "Invalid store config" }));
        return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "SUCCESS",
          GatewayPageURL: `http://127.0.0.1:${mockPort}/checkout/${tranId}`,
          sessionkey: `MOCK_SESS_${tranId}`,
        })
      );
      return;
    }

    if (url.pathname === "/validator/api/validationserverAPI.php") {
      const valId = url.searchParams.get("val_id") ?? "";
      for (const [tranId, entry] of behavior.txByTranId.entries()) {
        if (entry.val_id === valId) {
          if (entry.httpStatus === 503) {
            res.writeHead(503);
            res.end();
            return;
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              status: entry.status,
              tran_id: tranId,
              val_id: entry.val_id,
              amount: entry.amount,
              store_amount: entry.amount,
              currency_type: entry.currency,
              bank_tran_id: entry.bank_tran_id ?? `BANK_${tranId}`,
              card_type: entry.card_type ?? "bKash",
              card_brand: "MFS",
            })
          );
          return;
        }
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "INVALID_TRANSACTION", error: "Unknown val_id" }));
      return;
    }

    if (url.pathname === "/validator/api/merchantTransIDvalidationAPI.php") {
      const tranId = url.searchParams.get("tran_id") ?? "";
      const entry = behavior.txByTranId.get(tranId);
      if (!entry) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ element: [] }));
        return;
      }
      if (entry.httpStatus === 503) {
        res.writeHead(503);
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          element: [
            {
              status: entry.status,
              tran_id: tranId,
              val_id: entry.val_id ?? "",
              amount: entry.amount,
              store_amount: entry.amount,
              currency_type: entry.currency,
              bank_tran_id: entry.bank_tran_id ?? `BANK_${tranId}`,
              card_type: entry.card_type ?? "VISA",
              card_brand: "VISA",
            },
          ],
        })
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  mockPort = typeof addr === "object" && addr ? addr.port : 0;
  return {
    server,
    endpoints: {
      initUrl: `http://127.0.0.1:${mockPort}/gwprocess/v4/api.php`,
      validationUrl: `http://127.0.0.1:${mockPort}/validator/api/validationserverAPI.php`,
      orderQueryUrl: `http://127.0.0.1:${mockPort}/validator/api/merchantTransIDvalidationAPI.php`,
    },
  };
}

async function reqJson(url: string, init: RequestInit = {}) {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body };
}

async function postForm(url: string, fields: Record<string, string>) {
  const res = await fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
  return { status: res.status, location: res.headers.get("location") ?? "" };
}

async function signUp(
  baseUrl: string,
  email: string,
  name: string,
  phone: string
) {
  const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ email, password: "TempPass#1234", name, phone }),
  });
  assert.equal(res.status, 200);
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const data = (await res.json()) as { user: { id: string } };
  const tokRes = await fetch(`${baseUrl}/api/auth/token`, {
    headers: { Cookie: cookie, Origin: "http://localhost:3000" },
  });
  const tokData = (await tokRes.json()) as { token: string };
  return { userId: data.user.id, cookie, token: tokData.token };
}

async function mint(baseUrl: string, cookie: string) {
  const res = await fetch(`${baseUrl}/api/auth/token`, {
    headers: { Cookie: cookie, Origin: "http://localhost:3000" },
  });
  return ((await res.json()) as { token: string }).token;
}

async function main() {
  const behavior: MockBehavior = { init: "SUCCESS", txByTranId: new Map() };
  const mock = await startMockSslcommerz(behavior);
  setSslcommerzTestOverride({ mode: "SANDBOX", endpoints: mock.endpoints });

  const { db, client } = await connectToDatabase();
  await Promise.all([
    UserModel.init(),
    WasteCategoryModel.init(),
    ServiceAreaModel.init(),
    CollectionRequestModel.init(),
    PaymentModel.init(),
  ]);
  const auth = initAuth(db, client);
  const app = createApp(auth);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://localhost:${port}`;

  const stamp = Date.now();
  const emails = [
    `qa-p7-admin-${stamp}@example.com`,
    `qa-p7-cust-a-${stamp}@example.com`,
    `qa-p7-cust-b-${stamp}@example.com`,
    `qa-p7-op-${stamp}@example.com`,
  ];
  const userIds: Types.ObjectId[] = [];
  const catIds: Types.ObjectId[] = [];
  const areaIds: Types.ObjectId[] = [];
  const requestIds: Types.ObjectId[] = [];
  const initialRequestCount = await CollectionRequestModel.countDocuments();

  try {
    // 0. Health endpoint hides paymentGatewayMode
    const health = await reqJson(`${baseUrl}/api/v1/health`);
    assert.equal(health.status, 200);
    assert.equal("paymentGatewayMode" in health.body, false);
    console.log("PASS [health-privacy] paymentGatewayMode removed from public /health");

    const admin = await signUp(baseUrl, emails[0]!, "QA P7 Admin", "01700003001");
    const custA = await signUp(baseUrl, emails[1]!, "QA P7 Cust A", "01700003002");
    const custB = await signUp(baseUrl, emails[2]!, "QA P7 Cust B", "01700003003");
    const op = await signUp(baseUrl, emails[3]!, "QA P7 Operator", "01700003004");
    for (const u of [admin, custA, custB, op]) userIds.push(new Types.ObjectId(u.userId));

    await UserModel.updateOne({ _id: admin.userId }, { $set: { role: "ADMIN" } });
    await UserModel.updateOne({ _id: op.userId }, { $set: { role: "OPERATOR" } });
    const adminH = { "Content-Type": "application/json", Authorization: `Bearer ${await mint(baseUrl, admin.cookie)}` };
    const custAH = { "Content-Type": "application/json", Authorization: `Bearer ${custA.token}` };
    const custBH = { "Content-Type": "application/json", Authorization: `Bearer ${custB.token}` };
    const opH = { "Content-Type": "application/json", Authorization: `Bearer ${await mint(baseUrl, op.cookie)}` };

    const catPaid = await WasteCategoryModel.create({
      name: `QA P7 Paid ${stamp}`,
      slug: `qa-p7-paid-${stamp}`,
      description: "Paid cat",
      acceptedExamples: ["PET"],
      imageUrl: "https://example.com/p7.png",
      pricePerKgMinor: 2500, // BDT 25.00/kg
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    const catFree = await WasteCategoryModel.create({
      name: `QA P7 Free ${stamp}`,
      slug: `qa-p7-free-${stamp}`,
      description: "Zero-fee cat",
      acceptedExamples: ["Glass"],
      imageUrl: "https://example.com/p7f.png",
      pricePerKgMinor: 0,
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    const area = await ServiceAreaModel.create({
      name: `QA P7 Area ${stamp}`,
      city: "Dhaka",
      description: "Area",
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    catIds.push(catPaid._id, catFree._id);
    areaIds.push(area._id);

    const today = getDhakaTodayDateString();
    const makeAwaitingPayment = async (categoryId: Types.ObjectId, actualKg: string) => {
      const r = await reqJson(`${baseUrl}/api/v1/requests`, {
        method: "POST",
        headers: custAH,
        body: JSON.stringify({
          items: [{ categoryId: categoryId.toHexString(), estimatedWeightKg: "2" }],
          areaId: area._id.toHexString(),
          pickupAddress: "House 5, QA P7 Road",
          preferredPickupDate: today,
          preferredTimeSlot: "09:00-12:00",
        }),
      });
      const reqDoc = r.body.request as { id: string; requestNumber: string };
      requestIds.push(new Types.ObjectId(reqDoc.id));
      await reqJson(`${baseUrl}/api/v1/admin/requests/${reqDoc.id}/approve`, {
        method: "PATCH",
        headers: adminH,
        body: JSON.stringify({ operatorId: op.userId }),
      });
      await reqJson(`${baseUrl}/api/v1/operator/requests/${reqDoc.id}/schedule`, {
        method: "PATCH",
        headers: opH,
        body: JSON.stringify({ scheduledPickupDate: today, scheduledTimeSlot: "09:00-12:00" }),
      });
      await reqJson(`${baseUrl}/api/v1/operator/requests/${reqDoc.id}/collect`, {
        method: "PATCH",
        headers: opH,
        body: JSON.stringify({ items: [{ categoryId: categoryId.toHexString(), actualWeightKg: actualKg }] }),
      });
      return reqDoc;
    };

    const rSandbox = await makeAwaitingPayment(catPaid._id, "2"); // BDT 50.00
    const rLive = await makeAwaitingPayment(catPaid._id, "3"); // BDT 75.00
    const rFailRetry = await makeAwaitingPayment(catPaid._id, "1"); // BDT 25.00
    const rAmbig = await makeAwaitingPayment(catPaid._id, "1"); // BDT 25.00
    const rDelayed = await makeAwaitingPayment(catPaid._id, "2"); // BDT 50.00
    const rZeroFee = await makeAwaitingPayment(catFree._id, "2"); // BDT 0.00

    // 1. Unauthenticated initiation -> 401
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/payments/initiate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: rSandbox.id }),
      })).status,
      401
    );

    // 2. Customer B cannot pay Customer A's request -> 404
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/payments/initiate`, {
        method: "POST",
        headers: custBH,
        body: JSON.stringify({ requestId: rSandbox.id }),
      })).status,
      404
    );

    // 3. Ineligible status -> 409
    const rRequested = await reqJson(`${baseUrl}/api/v1/requests`, {
      method: "POST",
      headers: custAH,
      body: JSON.stringify({
        items: [{ categoryId: catPaid._id.toHexString(), estimatedWeightKg: "1" }],
        areaId: area._id.toHexString(),
        pickupAddress: "House 8, Ineligible",
        preferredPickupDate: today,
        preferredTimeSlot: "09:00-12:00",
      }),
    });
    const reqIneligId = (rRequested.body.request as { id: string }).id;
    requestIds.push(new Types.ObjectId(reqIneligId));
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/payments/initiate`, {
        method: "POST",
        headers: custAH,
        body: JSON.stringify({ requestId: reqIneligId }),
      })).status,
      409
    );

    // 4. Zero-fee request (unresolved AND waived) -> 400, 0 payment docs
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/payments/initiate`, {
        method: "POST",
        headers: custAH,
        body: JSON.stringify({ requestId: rZeroFee.id }),
      })).status,
      400
    );
    await reqJson(`${baseUrl}/api/v1/admin/requests/${rZeroFee.id}/zero-fee-resolution`, {
      method: "PATCH",
      headers: adminH,
      body: JSON.stringify({ decision: "WAIVED_FOR_RECYCLING", reason: "Zero-fee test waiver" }),
    });
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/payments/initiate`, {
        method: "POST",
        headers: custAH,
        body: JSON.stringify({ requestId: rZeroFee.id }),
      })).status,
      400
    );
    assert.equal(await PaymentModel.countDocuments({ requestId: rZeroFee.id }), 0);
    console.log("PASS [auth-idor-ineligible-zerofee] 401/404/409/400, 0 payment docs for zero-fee");

    // 5. Concurrent duplicate initiation -> [201, 409]
    const [init1, init2] = await Promise.all([
      reqJson(`${baseUrl}/api/v1/payments/initiate`, {
        method: "POST",
        headers: custAH,
        body: JSON.stringify({ requestId: rSandbox.id }),
      }),
      reqJson(`${baseUrl}/api/v1/payments/initiate`, {
        method: "POST",
        headers: custAH,
        body: JSON.stringify({ requestId: rSandbox.id }),
      }),
    ]);
    assert.deepEqual([init1.status, init2.status].sort((a, b) => a - b), [201, 409]);
    const winnerInit = init1.status === 201 ? init1 : init2;
    const sbPayment = winnerInit.body.payment as { id: string; tranId: string; gatewayMode: string; sessionKey?: unknown };
    assert.equal(sbPayment.gatewayMode, "SANDBOX");
    assert.equal("sessionKey" in sbPayment, false); // never leak sessionKey!
    console.log(`PASS [concurrent-init] [201, 409] tranId=${sbPayment.tranId}`);

    // 6. Forged callback, mismatch, unknown tranId, duplicate callback/IPN & successful SANDBOX verification
    behavior.txByTranId.set(sbPayment.tranId, {
      status: "INVALID_TRANSACTION",
      amount: "50.00",
      currency: "BDT",
      val_id: "VAL_FORGED_1",
    });
    await postForm(`${baseUrl}/api/v1/payments/sslcommerz/success`, { tran_id: sbPayment.tranId, val_id: "VAL_FORGED_1" });
    assert.equal((await PaymentModel.findOne({ tranId: sbPayment.tranId }))?.paymentStatus, "PENDING");

    // Unknown tran_id
    const unknownRes = await postForm(`${baseUrl}/api/v1/payments/sslcommerz/success`, { tran_id: "ECP-DOESNOTEXIST", val_id: "V" });
    assert.equal(unknownRes.status, 303);

    // Amount mismatch (49.00 instead of 50.00) & currency mismatch (USD)
    behavior.txByTranId.set(sbPayment.tranId, { status: "VALID", amount: "49.00", currency: "BDT", val_id: "VAL_AMT_BAD" });
    await postForm(`${baseUrl}/api/v1/payments/sslcommerz/success`, { tran_id: sbPayment.tranId, val_id: "VAL_AMT_BAD" });
    assert.equal((await PaymentModel.findOne({ tranId: sbPayment.tranId }))?.paymentStatus, "PENDING");

    behavior.txByTranId.set(sbPayment.tranId, { status: "VALID", amount: "50.00", currency: "USD", val_id: "VAL_CUR_BAD" });
    await postForm(`${baseUrl}/api/v1/payments/sslcommerz/success`, { tran_id: sbPayment.tranId, val_id: "VAL_CUR_BAD" });
    assert.equal((await PaymentModel.findOne({ tranId: sbPayment.tranId }))?.paymentStatus, "PENDING");

    // Valid payment + concurrent callback & IPN race!
    behavior.txByTranId.set(sbPayment.tranId, { status: "VALID", amount: "50.00", currency: "BDT", val_id: "VAL_SB_OK_1", card_type: "bKash" });
    await Promise.all([
      postForm(`${baseUrl}/api/v1/payments/sslcommerz/success`, { tran_id: sbPayment.tranId, val_id: "VAL_SB_OK_1" }),
      postForm(`${baseUrl}/api/v1/payments/sslcommerz/ipn`, { tran_id: sbPayment.tranId, val_id: "VAL_SB_OK_1" }),
      postForm(`${baseUrl}/api/v1/payments/sslcommerz/ipn`, { tran_id: sbPayment.tranId, val_id: "VAL_SB_OK_1" }),
    ]);
    const paidSb = await PaymentModel.findOne({ tranId: sbPayment.tranId }).lean();
    assert.equal(paidSb?.paymentStatus, "PAID");
    const sbReqAfter = await CollectionRequestModel.findById(rSandbox.id).lean();
    assert.equal(sbReqAfter?.requestStatus, "PAID");
    assert.equal(sbReqAfter?.paymentStatus, "PAID");
    assert.equal(sbReqAfter?.activePaymentTranId, null);
    assert.equal(sbReqAfter?.statusHistory.filter((h) => h.status === "PAID").length, 1);
    assert.equal(sbReqAfter?.statusHistory.at(-1)?.changedByRole, "CUSTOMER");
    assert.equal(sbReqAfter?.statusHistory.at(-1)?.changedBy.toHexString(), custA.userId);
    // Cancel callback AFTER PAID must NEVER overwrite PAID!
    await postForm(`${baseUrl}/api/v1/payments/sslcommerz/cancel`, { tran_id: sbPayment.tranId });
    assert.equal((await PaymentModel.findOne({ tranId: sbPayment.tranId }))?.paymentStatus, "PAID");
    console.log("PASS [sandbox-verify-race] forged/mismatch/unknown rejected, concurrent callback+IPN idempotent PAID");

    // 7. Failed, cancelled, retry & ambiguous/timeout init + callback
    const fInit = await reqJson(`${baseUrl}/api/v1/payments/initiate`, { method: "POST", headers: custAH, body: JSON.stringify({ requestId: rFailRetry.id }) });
    const fTran1 = (fInit.body.payment as { tranId: string }).tranId;
    behavior.txByTranId.set(fTran1, { status: "FAILED", amount: "25.00", currency: "BDT" });
    await postForm(`${baseUrl}/api/v1/payments/sslcommerz/fail`, { tran_id: fTran1 });
    assert.equal((await PaymentModel.findOne({ tranId: fTran1 }))?.paymentStatus, "FAILED");
    assert.equal((await CollectionRequestModel.findById(rFailRetry.id))?.paymentStatus, "FAILED");

    const fRetry = await reqJson(`${baseUrl}/api/v1/payments/initiate`, { method: "POST", headers: custAH, body: JSON.stringify({ requestId: rFailRetry.id }) });
    assert.equal(fRetry.status, 201);
    const fTran2 = (fRetry.body.payment as { tranId: string }).tranId;
    behavior.txByTranId.set(fTran2, { status: "CANCELLED", amount: "25.00", currency: "BDT" });
    await postForm(`${baseUrl}/api/v1/payments/sslcommerz/cancel`, { tran_id: fTran2 });
    const fDoc2 = await PaymentModel.findOne({ tranId: fTran2 }).lean();
    assert.equal(fDoc2?.paymentStatus, "FAILED");
    assert.equal(fDoc2?.gatewayOutcome, "CANCELLED");

    // Ambiguous init (HTTP 503) stays PENDING (202)!
    behavior.init = "HTTP_503";
    const ambInit = await reqJson(`${baseUrl}/api/v1/payments/initiate`, { method: "POST", headers: custAH, body: JSON.stringify({ requestId: rAmbig.id }) });
    assert.equal(ambInit.status, 202);
    const ambTran = (ambInit.body.payment as { tranId: string }).tranId;
    behavior.init = "SUCCESS";
    // Simulate session expired past 30 min + ambiguous 503 on /fail -> MUST stay PENDING!
    await PaymentModel.updateOne({ tranId: ambTran }, { $set: { expiresAt: new Date(Date.now() - 60_000) } });
    behavior.txByTranId.set(ambTran, { status: "VALID", amount: "25.00", currency: "BDT", httpStatus: 503 });
    await postForm(`${baseUrl}/api/v1/payments/sslcommerz/fail`, { tran_id: ambTran });
    assert.equal((await PaymentModel.findOne({ tranId: ambTran }))?.paymentStatus, "PENDING");
    console.log("PASS [fail-cancel-ambiguous] definitive fail/cancel allow retry; expired+503 stays PENDING");

    // 8. Delayed success from older PENDING attempt supersedes newer PENDING attempt!
    const dInit = await reqJson(`${baseUrl}/api/v1/payments/initiate`, { method: "POST", headers: custAH, body: JSON.stringify({ requestId: rDelayed.id }) });
    const oldTran = (dInit.body.payment as { tranId: string }).tranId;
    const newerTran = `ECP-NEWER${String(stamp).slice(-8)}`;
    await PaymentModel.create({
      requestId: new Types.ObjectId(rDelayed.id),
      requestNumberSnapshot: rDelayed.requestNumber,
      customerId: new Types.ObjectId(custA.userId),
      customerNameSnapshot: "QA P7 Cust A",
      customerEmailSnapshot: emails[1]!,
      tranId: newerTran,
      gateway: "SSLCOMMERZ",
      gatewayMode: "SANDBOX",
      amountMinor: 5000,
      currency: "BDT",
      paymentStatus: "PENDING",
      expiresAt: new Date(Date.now() + 30 * 60_000),
      events: [{ type: "INITIATED", note: "Simulated newer attempt", at: new Date() }],
    });
    await CollectionRequestModel.updateOne({ _id: rDelayed.id }, { $set: { activePaymentTranId: newerTran } });
    behavior.txByTranId.set(oldTran, { status: "VALID", amount: "50.00", currency: "BDT", val_id: "VAL_OLD_WIN" });
    await postForm(`${baseUrl}/api/v1/payments/sslcommerz/ipn`, { tran_id: oldTran, val_id: "VAL_OLD_WIN" });
    assert.equal((await PaymentModel.findOne({ tranId: oldTran }))?.paymentStatus, "PAID");
    const newerAfter = await PaymentModel.findOne({ tranId: newerTran }).lean();
    assert.equal(newerAfter?.paymentStatus, "FAILED");
    assert.equal(newerAfter?.gatewayOutcome, "SUPERSEDED");
    assert.equal(newerAfter?.supersededByTranId, oldTran);
    assert.equal((await CollectionRequestModel.findById(rDelayed.id))?.activePaymentTranId, null);
    console.log("PASS [delayed-older-success] old attempt verified PAID, newer PENDING superseded");

    // 9. Switch isolated mock to LIVE -> verify mode mismatch does NOT mutate historical SANDBOX payment!
    setSslcommerzTestOverride({ mode: "LIVE", endpoints: mock.endpoints });
    const modeMismatch = await reqJson(`${baseUrl}/api/v1/payments/${ambTran}/verify`, { method: "POST", headers: custAH });
    assert.equal(modeMismatch.status, 409);
    assert.equal((modeMismatch.body.error as { code: string }).code, "GATEWAY_MODE_MISMATCH");
    assert.equal((await PaymentModel.findOne({ tranId: ambTran }))?.paymentStatus, "PENDING");

    // Successful mocked LIVE payment (BDT 75.00 = 7500 paisa)
    const liveInit = await reqJson(`${baseUrl}/api/v1/payments/initiate`, { method: "POST", headers: custAH, body: JSON.stringify({ requestId: rLive.id }) });
    assert.equal(liveInit.status, 201);
    const liveTran = (liveInit.body.payment as { tranId: string; gatewayMode: string }).tranId;
    assert.equal((liveInit.body.payment as { gatewayMode: string }).gatewayMode, "LIVE");
    behavior.txByTranId.set(liveTran, { status: "VALID", amount: "75.00", currency: "BDT", val_id: "VAL_LIVE_MOCK_1", card_type: "VISA" });
    await postForm(`${baseUrl}/api/v1/payments/sslcommerz/success`, { tran_id: liveTran, val_id: "VAL_LIVE_MOCK_1" });
    assert.equal((await PaymentModel.findOne({ tranId: liveTran }))?.paymentStatus, "PAID");
    console.log("PASS [mode-mismatch-live-mock] 409 no-mutation on mode mismatch; mocked LIVE PAID=BDT 75.00");

    // 10. Customer ownership & Live-only revenue aggregation!
    const bPayments = await reqJson(`${baseUrl}/api/v1/payments/my`, { headers: custBH });
    assert.equal((bPayments.body.data as unknown[]).length, 0);
    assert.equal((await reqJson(`${baseUrl}/api/v1/payments/my/${sbPayment.id}`, { headers: custBH })).status, 404);

    // Customer overview counts ONLY LIVE PAID (BDT 75.00 = 7500 paisa), excludes SANDBOX (BDT 100.00)!
    const custOv = await reqJson(`${baseUrl}/api/v1/customer/overview`, { headers: custAH });
    assert.equal((custOv.body.overview as { totalAmountPaidMinor: number }).totalAmountPaidMinor, 7500);

    // Admin revenue summary strictly separates LIVE actual revenue vs SANDBOX vs zero-fee waived!
    const rev = await reqJson(`${baseUrl}/api/v1/admin/payments/revenue-summary`, { headers: adminH });
    const summary = rev.body.summary as {
      actualRevenueMinor: number;
      actualPaidCount: number;
      sandboxPaidMinor: number;
      sandboxPaidCount: number;
      zeroFeeWaivedRequestCount: number;
    };
    assert.equal(summary.actualRevenueMinor, 7500);
    assert.equal(summary.actualPaidCount, 1);
    assert.equal(summary.sandboxPaidMinor, 10000); // rSandbox 50 + rDelayed 50
    assert.equal(summary.sandboxPaidCount, 2);
    assert.equal(summary.zeroFeeWaivedRequestCount, 1);
    console.log("PASS [ownership-revenue] LIVE actual=BDT 75.00 (1), SANDBOX excluded=BDT 100.00 (2), zeroFeeWaived=1");

    console.log("\nALL PHASE 7 MOCK GATEWAY TESTS PASSED (NO REAL MONEY USED).");
  } finally {
    setSslcommerzTestOverride(null);
    if (requestIds.length > 0) {
      await PaymentModel.deleteMany({ requestId: { $in: requestIds } });
      await CollectionRequestModel.deleteMany({ _id: { $in: requestIds } });
    }
    if (catIds.length > 0) await WasteCategoryModel.deleteMany({ _id: { $in: catIds } });
    if (areaIds.length > 0) await ServiceAreaModel.deleteMany({ _id: { $in: areaIds } });
    if (userIds.length > 0) {
      await db.collection("session").deleteMany({ userId: { $in: userIds } });
      await db.collection("account").deleteMany({ userId: { $in: userIds } });
      await db.collection("user").deleteMany({ _id: { $in: userIds } });
    }
    if (initialRequestCount === 0 && (await CollectionRequestModel.countDocuments()) === 0) {
      await db
        .collection<{ _id: string }>("counters")
        .deleteMany({ _id: { $regex: "^collectionRequest:" } });
    }
    const [remPay, remReq, remCat, remArea, remUser] = await Promise.all([
      PaymentModel.countDocuments(),
      CollectionRequestModel.countDocuments(),
      WasteCategoryModel.countDocuments({ _id: { $in: catIds } }),
      ServiceAreaModel.countDocuments({ _id: { $in: areaIds } }),
      db.collection("user").countDocuments({ email: { $in: emails } }),
    ]);
    console.log(`CLEANUP [atlas] payments=${remPay}, reqs=${remReq}, cats=${remCat}, areas=${remArea}, users=${remUser}`);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => mock.server.close(() => resolve()));
    await disconnectFromDatabase();
  }
}

void main().catch((err) => {
  console.error("Phase 7 verification FAILED:", sanitizeErrorMessage(err));
  process.exit(1);
});
