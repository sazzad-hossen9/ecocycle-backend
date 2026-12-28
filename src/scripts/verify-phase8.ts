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
import { NotificationModel } from "../modules/notification/notification.model.ts";
import { PaymentModel } from "../modules/payment/payment.model.ts";
import { setSslcommerzTestOverride } from "../modules/payment/sslcommerz.client.ts";
import { RecyclingRecordModel } from "../modules/recycling/recycling.model.ts";
import { RecyclingCenterModel } from "../modules/recycling-center/recycling-center.model.ts";
import { UserModel } from "../modules/user/user.model.ts";

async function startMockSslcommerz() {
  const txByTranId = new Map<
    string,
    { status: string; amount: string; currency: string; valId: string }
  >();
  let mockPort = 0;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${mockPort}`);

    if (url.pathname === "/gwprocess/v4/api.php" && req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
      const tranId = form.get("tran_id") ?? "";
      const amount = form.get("total_amount") ?? "0.00";
      txByTranId.set(tranId, {
        status: "VALID",
        amount,
        currency: "BDT",
        valId: `VAL_P8_${tranId}`,
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "SUCCESS",
          GatewayPageURL: `http://127.0.0.1:${mockPort}/checkout/${tranId}`,
          sessionkey: `SK_${tranId}`,
        })
      );
      return;
    }

    if (url.pathname === "/validator/api/validationserverAPI.php") {
      const valId = url.searchParams.get("val_id") ?? "";
      for (const [tranId, entry] of txByTranId.entries()) {
        if (entry.valId === valId) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              status: entry.status,
              tran_id: tranId,
              val_id: entry.valId,
              amount: entry.amount,
              store_amount: entry.amount,
              currency_type: entry.currency,
              bank_tran_id: `BANK_P8_${tranId}`,
              card_type: "bKash",
              card_brand: "MFS",
            })
          );
          return;
        }
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "INVALID_TRANSACTION" }));
      return;
    }

    if (url.pathname === "/validator/api/merchantTransIDvalidationAPI.php") {
      const tranId = url.searchParams.get("tran_id") ?? "";
      const entry = txByTranId.get(tranId);
      if (!entry) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ element: [] }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          element: [
            {
              status: entry.status,
              tran_id: tranId,
              val_id: entry.valId,
              amount: entry.amount,
              store_amount: entry.amount,
              currency_type: entry.currency,
              bank_tran_id: `BANK_P8_${tranId}`,
              card_type: "bKash",
              card_brand: "MFS",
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
  mockPort = (server.address() as { port: number }).port;
  return {
    server,
    txByTranId,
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
  return { status: res.status };
}

async function signUp(baseUrl: string, email: string, name: string, phone: string) {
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
  const mock = await startMockSslcommerz();
  setSslcommerzTestOverride({ mode: "SANDBOX", endpoints: mock.endpoints });

  const { db, client } = await connectToDatabase();
  await Promise.all([
    UserModel.init(),
    WasteCategoryModel.init(),
    ServiceAreaModel.init(),
    RecyclingCenterModel.init(),
    CollectionRequestModel.init(),
    RecyclingRecordModel.init(),
    PaymentModel.init(),
    NotificationModel.init(),
  ]);

  const auth = initAuth(db, client);
  const app = createApp(auth);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://localhost:${port}`;

  const stamp = Date.now();
  const emails = [
    `qa-p8-admin-${stamp}@example.com`,
    `qa-p8-cust-${stamp}@example.com`,
    `qa-p8-op1-${stamp}@example.com`,
    `qa-p8-op2-${stamp}@example.com`,
  ];
  const userIds: Types.ObjectId[] = [];
  const catIds: Types.ObjectId[] = [];
  const areaIds: Types.ObjectId[] = [];
  const centerIds: Types.ObjectId[] = [];
  const requestIds: Types.ObjectId[] = [];
  const initialRequestCount = await CollectionRequestModel.countDocuments();

  try {
    const admin = await signUp(baseUrl, emails[0]!, "QA P8 Admin", "01700008001");
    const cust = await signUp(baseUrl, emails[1]!, "QA P8 Customer", "01700008002");
    const op1 = await signUp(baseUrl, emails[2]!, "QA P8 Operator 1", "01700008003");
    const op2 = await signUp(baseUrl, emails[3]!, "QA P8 Operator 2", "01700008004");
    for (const u of [admin, cust, op1, op2]) {
      userIds.push(new Types.ObjectId(u.userId));
    }
    await UserModel.updateOne({ _id: admin.userId }, { $set: { role: "ADMIN" } });
    await UserModel.updateOne({ _id: op1.userId }, { $set: { role: "OPERATOR" } });
    await UserModel.updateOne({ _id: op2.userId }, { $set: { role: "OPERATOR" } });

    const adminH = { "Content-Type": "application/json", Authorization: `Bearer ${await mint(baseUrl, admin.cookie)}` };
    const custH = { "Content-Type": "application/json", Authorization: `Bearer ${cust.token}` };
    const op1H = { "Content-Type": "application/json", Authorization: `Bearer ${await mint(baseUrl, op1.cookie)}` };
    const op2H = { "Content-Type": "application/json", Authorization: `Bearer ${await mint(baseUrl, op2.cookie)}` };

    // 1. RBAC on Admin Analytics & Notifications
    assert.equal((await reqJson(`${baseUrl}/api/v1/notifications`)).status, 401);
    assert.equal((await reqJson(`${baseUrl}/api/v1/admin/analytics/overview`)).status, 401);
    assert.equal((await reqJson(`${baseUrl}/api/v1/admin/analytics/overview`, { headers: custH })).status, 403);
    assert.equal((await reqJson(`${baseUrl}/api/v1/admin/analytics/overview`, { headers: op1H })).status, 403);
    console.log("PASS [rbac-analytics-notifications] 401 unauth, 403 cust/op on admin analytics");

    // Seed master data
    const catPlastic = await WasteCategoryModel.create({
      name: `QA P8 Plastic ${stamp}`,
      slug: `qa-p8-plastic-${stamp}`,
      description: "Plastic recyclables",
      acceptedExamples: ["PET"],
      imageUrl: "https://example.com/p8-plastic.png",
      pricePerKgMinor: 2000, // BDT 20/kg
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    const catFree = await WasteCategoryModel.create({
      name: `QA P8 Free ${stamp}`,
      slug: `qa-p8-free-${stamp}`,
      description: "Zero fee category",
      acceptedExamples: ["Paper"],
      imageUrl: "https://example.com/p8-free.png",
      pricePerKgMinor: 0,
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    const area1 = await ServiceAreaModel.create({
      name: `QA P8 Dhanmondi ${stamp}`,
      city: "Dhaka",
      description: "Area 1",
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    const area2 = await ServiceAreaModel.create({
      name: `QA P8 Gulshan ${stamp}`,
      city: "Dhaka",
      description: "Area 2",
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    const center = await RecyclingCenterModel.create({
      name: `QA P8 Center ${stamp}`,
      city: "Dhaka",
      address: "Plot 8, Tejgaon",
      acceptedCategoryIds: [],
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    catIds.push(catPlastic._id, catFree._id);
    areaIds.push(area1._id, area2._id);
    centerIds.push(center._id);

    const today = getDhakaTodayDateString();
    const createReq = async (areaId: Types.ObjectId, categoryId: Types.ObjectId, estKg: string) => {
      const r = await reqJson(`${baseUrl}/api/v1/requests`, {
        method: "POST",
        headers: custH,
        body: JSON.stringify({
          items: [{ categoryId: categoryId.toHexString(), estimatedWeightKg: estKg }],
          areaId: areaId.toHexString(),
          pickupAddress: "House 8, QA P8 Road",
          preferredPickupDate: today,
          preferredTimeSlot: "09:00-12:00",
        }),
      });
      assert.equal(r.status, 201);
      const doc = r.body.request as { id: string; requestNumber: string };
      requestIds.push(new Types.ObjectId(doc.id));
      return doc;
    };

    // Request A: SANDBOX PAID -> RECYCLED -> COMPLETED (4 kg plastic = 4000g, BDT 80.00)
    const rSandbox = await createReq(area1._id, catPlastic._id, "4");
    // Request B: LIVE PAID (mocked) -> not yet completed (2 kg plastic = 2000g, BDT 40.00)
    const rLive = await createReq(area1._id, catPlastic._id, "2");
    // Request C: Zero-fee WAIVED_FOR_RECYCLING -> 0 payment docs (1.5 kg = 1500g)
    const rWaived = await createReq(area2._id, catFree._id, "1.5");
    // Request D: Zero-fee CANCEL_ZERO_FEE -> MUST stay in collected-waste analytics (1 kg = 1000g)
    const rCancelZero = await createReq(area2._id, catFree._id, "1");
    // Request E: Rejected (verifies rejection notification)
    const rReject = await createReq(area1._id, catPlastic._id, "1");
    // Request F: Customer cancelled (verifies cancel notification)
    const rCustCancel = await createReq(area1._id, catPlastic._id, "1");

    // Admin received REQUEST_CREATED for all 6 requests!
    const adminNotifAfterCreate = await reqJson(`${baseUrl}/api/v1/notifications`, { headers: adminH });
    const createdNotifs = (adminNotifAfterCreate.body.data as { type: string }[]).filter(
      (n) => n.type === "REQUEST_CREATED"
    );
    assert.equal(createdNotifs.length, 6);

    // Reject E & Cancel F
    await reqJson(`${baseUrl}/api/v1/admin/requests/${rReject.id}/reject`, {
      method: "PATCH",
      headers: adminH,
      body: JSON.stringify({ reason: "Outside pickup schedule window." }),
    });
    await reqJson(`${baseUrl}/api/v1/requests/my/${rCustCancel.id}/cancel`, {
      method: "PATCH",
      headers: custH,
      body: JSON.stringify({ reason: "Changed plans" }),
    });

    // Helper: approve -> reassign op2 -> op1 -> schedule -> collect
    const runToCollected = async (reqId: string, categoryId: Types.ObjectId, actualKg: string, testReassign = false) => {
      await reqJson(`${baseUrl}/api/v1/admin/requests/${reqId}/approve`, {
        method: "PATCH",
        headers: adminH,
        body: JSON.stringify({ operatorId: testReassign ? op2.userId : op1.userId }),
      });
      if (testReassign) {
        await reqJson(`${baseUrl}/api/v1/admin/requests/${reqId}/reassign`, {
          method: "PATCH",
          headers: adminH,
          body: JSON.stringify({ operatorId: op1.userId, reason: "Route balance" }),
        });
      }
      await reqJson(`${baseUrl}/api/v1/operator/requests/${reqId}/schedule`, {
        method: "PATCH",
        headers: op1H,
        body: JSON.stringify({ scheduledPickupDate: today, scheduledTimeSlot: "09:00-12:00" }),
      });
      await reqJson(`${baseUrl}/api/v1/operator/requests/${reqId}/collect`, {
        method: "PATCH",
        headers: op1H,
        body: JSON.stringify({ items: [{ categoryId: categoryId.toHexString(), actualWeightKg: actualKg }] }),
      });
    };

    await runToCollected(rSandbox.id, catPlastic._id, "4", true);
    await runToCollected(rWaived.id, catFree._id, "1.5");
    await runToCollected(rCancelZero.id, catFree._id, "1");

    // Zero-fee resolutions
    await reqJson(`${baseUrl}/api/v1/admin/requests/${rWaived.id}/zero-fee-resolution`, {
      method: "PATCH",
      headers: adminH,
      body: JSON.stringify({ decision: "WAIVED_FOR_RECYCLING", reason: "Waive for recycling" }),
    });
    await reqJson(`${baseUrl}/api/v1/admin/requests/${rCancelZero.id}/zero-fee-resolution`, {
      method: "PATCH",
      headers: adminH,
      body: JSON.stringify({ decision: "CANCEL_ZERO_FEE", reason: "Close zero fee collected" }),
    });

    // SANDBOX payment + duplicate IPN -> EXACTLY 1 PAYMENT_COMPLETED notification per recipient!
    const sbInit = await reqJson(`${baseUrl}/api/v1/payments/initiate`, {
      method: "POST",
      headers: custH,
      body: JSON.stringify({ requestId: rSandbox.id }),
    });
    const sbTran = (sbInit.body.payment as { tranId: string }).tranId;
    await Promise.all([
      postForm(`${baseUrl}/api/v1/payments/sslcommerz/success`, { tran_id: sbTran, val_id: `VAL_P8_${sbTran}` }),
      postForm(`${baseUrl}/api/v1/payments/sslcommerz/ipn`, { tran_id: sbTran, val_id: `VAL_P8_${sbTran}` }),
      postForm(`${baseUrl}/api/v1/payments/sslcommerz/ipn`, { tran_id: sbTran, val_id: `VAL_P8_${sbTran}` }),
    ]);

    // Recycle & complete rSandbox (4 kg -> 3 kg recyclable + 1 kg non-recyclable = 75% rate!)
    await reqJson(`${baseUrl}/api/v1/operator/recycling/${rSandbox.id}/items/${catPlastic._id.toHexString()}`, {
      method: "PUT",
      headers: op1H,
      body: JSON.stringify({
        recyclableWeightKg: "3",
        nonRecyclableWeightKg: "1",
        recyclingCenterId: center._id.toHexString(),
        notes: "Sorted cleanly",
      }),
    });
    await reqJson(`${baseUrl}/api/v1/operator/recycling/${rSandbox.id}/complete`, {
      method: "POST",
      headers: op1H,
    });

    // LIVE mocked payment for rLive (2 kg = BDT 40.00 = 4000 paisa)
    setSslcommerzTestOverride({ mode: "LIVE", endpoints: mock.endpoints });
    await runToCollected(rLive.id, catPlastic._id, "2");
    const liveInit = await reqJson(`${baseUrl}/api/v1/payments/initiate`, {
      method: "POST",
      headers: custH,
      body: JSON.stringify({ requestId: rLive.id }),
    });
    const liveTran = (liveInit.body.payment as { tranId: string }).tranId;
    await postForm(`${baseUrl}/api/v1/payments/sslcommerz/success`, {
      tran_id: liveTran,
      val_id: `VAL_P8_${liveTran}`,
    });

    // 2. Notification Assertions: lifecycle types, zero duplicates on repeat IPN, IDOR protection, mark-read & mark-all!
    const custNotifsRes = await reqJson(`${baseUrl}/api/v1/notifications?pageSize=50`, { headers: custH });
    const custNotifs = custNotifsRes.body.data as { id: string; type: string; isRead: boolean }[];
    const custTypes = new Set(custNotifs.map((n) => n.type));
    for (const expectedType of [
      "REQUEST_APPROVED",
      "OPERATOR_REASSIGNED",
      "REQUEST_REJECTED",
      "PICKUP_SCHEDULED",
      "WASTE_COLLECTED",
      "PAYMENT_COMPLETED",
      "RECYCLING_COMPLETED",
      "ZERO_FEE_RESOLVED",
    ]) {
      assert.equal(custTypes.has(expectedType), true, `Missing Customer notification type: ${expectedType}`);
    }
    // Exactly 2 PAYMENT_COMPLETED for Customer (1 SANDBOX + 1 LIVE — NOT 4 from duplicate IPN!)
    assert.equal(custNotifs.filter((n) => n.type === "PAYMENT_COMPLETED").length, 2);

    // Op2 received OPERATOR_REASSIGNED away notification
    const op2Notifs = (await reqJson(`${baseUrl}/api/v1/notifications`, { headers: op2H })).body.data as { type: string }[];
    assert.equal(op2Notifs.some((n) => n.type === "OPERATOR_REASSIGNED"), true);

    // Cross-user IDOR: Op1 cannot mark Customer notification as read -> 404
    const targetId = custNotifs[0]!.id;
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/notifications/${targetId}/read`, { method: "PATCH", headers: op1H })).status,
      404
    );

    // Mark one read & mark all read
    const unreadBefore = (await reqJson(`${baseUrl}/api/v1/notifications/unread-count`, { headers: custH })).body.unreadCount as number;
    assert.ok(unreadBefore >= 2);
    const markOne = await reqJson(`${baseUrl}/api/v1/notifications/${targetId}/read`, { method: "PATCH", headers: custH });
    assert.equal(markOne.status, 200);
    assert.equal(markOne.body.unreadCount, unreadBefore - 1);
    const markAll = await reqJson(`${baseUrl}/api/v1/notifications/read-all`, { method: "PATCH", headers: custH });
    assert.equal(markAll.status, 200);
    assert.equal(markAll.body.unreadCount, 0);
    console.log("PASS [notifications] all lifecycle types fired, 0 IPN duplicates, 404 IDOR, read/read-all exact");

    // 3. Challenge 3 Admin Analytics Aggregations Assertions!
    const analyticsRes = await reqJson(`${baseUrl}/api/v1/admin/analytics/overview?months=6`, { headers: adminH });
    assert.equal(analyticsRes.status, 200);
    const ov = analyticsRes.body.overview as {
      kpis: {
        totalRequests: number;
        completedRequests: number;
        totalWasteCollectedGrams: number;
        totalRecycledWasteGrams: number;
        totalNonRecycledWasteGrams: number;
        actualRevenueMinor: number;
        actualPaidCount: number;
        sandboxPaidMinor: number;
        sandboxPaidCount: number;
        zeroFeeWaivedRequestCount: number;
      };
      monthlyCollections: { requestCount: number; collectedWeightGrams: number }[];
      monthlyRevenue: { revenueMinor: number; paidCount: number }[];
      wasteByCategory: { categoryId: string; collectedWeightGrams: number }[];
      recyclingSplit: { recyclableWeightGrams: number; nonRecyclableWeightGrams: number; recyclingRatePercent: number };
      statusDistribution: { status: string; count: number }[];
      areaStats: { areaId: string; requestCount: number; collectedWeightGrams: number }[];
      centerPerformance: { recyclingCenterId: string; processedRecords: number; recyclableWeightGrams: number; nonRecyclableWeightGrams: number; recyclingRatePercent: number }[];
    };

    // Total collected = 4000 (rSandbox) + 2000 (rLive) + 1500 (rWaived) + 1000 (rCancelZero!) = 8500g
    assert.equal(ov.kpis.totalRequests, 6);
    assert.equal(ov.kpis.completedRequests, 1);
    assert.equal(ov.kpis.totalWasteCollectedGrams, 8500);
    assert.equal(ov.kpis.totalRecycledWasteGrams, 3000);
    assert.equal(ov.kpis.totalNonRecycledWasteGrams, 1000);
    // Revenue strictly LIVE (4000 paisa = BDT 40.00), excludes SANDBOX (8000 paisa = BDT 80.00) & WAIVED (0 docs)
    assert.equal(ov.kpis.actualRevenueMinor, 4000);
    assert.equal(ov.kpis.actualPaidCount, 1);
    assert.equal(ov.kpis.sandboxPaidMinor, 8000);
    assert.equal(ov.kpis.sandboxPaidCount, 1);
    assert.equal(ov.kpis.zeroFeeWaivedRequestCount, 1);
    assert.equal(await PaymentModel.countDocuments({ requestId: rWaived.id }), 0);

    // Monthly series (6 buckets)
    assert.equal(ov.monthlyCollections.length, 6);
    assert.equal(ov.monthlyCollections.reduce((a, b) => a + b.requestCount, 0), 6);
    assert.equal(ov.monthlyCollections.reduce((a, b) => a + b.collectedWeightGrams, 0), 8500);
    assert.equal(ov.monthlyRevenue.length, 6);
    assert.equal(ov.monthlyRevenue.reduce((a, b) => a + b.revenueMinor, 0), 4000);

    // By category: Plastic = 6000g, Free = 2500g (incl CANCEL_ZERO_FEE!)
    const plastRow = ov.wasteByCategory.find((c) => c.categoryId === catPlastic._id.toHexString());
    const freeRow = ov.wasteByCategory.find((c) => c.categoryId === catFree._id.toHexString());
    assert.equal(plastRow?.collectedWeightGrams, 6000);
    assert.equal(freeRow?.collectedWeightGrams, 2500);

    // Area stats: area1 = 4 req / 6000g, area2 = 2 req / 2500g
    const a1 = ov.areaStats.find((a) => a.areaId === area1._id.toHexString());
    const a2 = ov.areaStats.find((a) => a.areaId === area2._id.toHexString());
    assert.equal(a1?.requestCount, 4);
    assert.equal(a1?.collectedWeightGrams, 6000);
    assert.equal(a2?.requestCount, 2);
    assert.equal(a2?.collectedWeightGrams, 2500);

    // Center performance: 1 record, 3000g recyclable / 1000g non-recyclable = 75%
    const cRow = ov.centerPerformance.find((c) => c.recyclingCenterId === center._id.toHexString());
    assert.equal(cRow?.processedRecords, 1);
    assert.equal(cRow?.recyclableWeightGrams, 3000);
    assert.equal(cRow?.nonRecyclableWeightGrams, 1000);
    assert.equal(cRow?.recyclingRatePercent, 75);
    assert.equal(ov.recyclingSplit.recyclingRatePercent, 75);

    // Status distribution sums to 6
    assert.equal(ov.statusDistribution.length, 9);
    assert.equal(ov.statusDistribution.reduce((a, b) => a + b.count, 0), 6);
    console.log("PASS [analytics-challenge3] all 7 pipelines exact: collected=8500g (incl CANCEL_ZERO_FEE), LIVE rev=BDT 40.00, SANDBOX excl=BDT 80.00, waived=1 (0 docs), center=75%");

    // 4. Enhanced Operator Details & Operator Self-Profile Update
    const opDetailsRes = await reqJson(`${baseUrl}/api/v1/admin/operators/${op1.userId}`, { headers: adminH });
    assert.equal(opDetailsRes.status, 200);
    const opStats = opDetailsRes.body.stats as {
      assignedRequests: number;
      completedRequests: number;
      totalCollectedGrams: number;
      recentAssignedRequests: unknown[];
    };
    assert.equal(opStats.assignedRequests, 4);
    assert.equal(opStats.completedRequests, 1);
    assert.equal(opStats.totalCollectedGrams, 8500);
    assert.equal(opStats.recentAssignedRequests.length, 4);

    const opProfilePatch = await reqJson(`${baseUrl}/api/v1/users/me`, {
      method: "PATCH",
      headers: op1H,
      body: JSON.stringify({ name: "QA P8 Operator 1 Updated", phone: "01700009999" }),
    });
    assert.equal(opProfilePatch.status, 200);
    assert.equal((opProfilePatch.body.user as { name: string }).name, "QA P8 Operator 1 Updated");
    console.log("PASS [operator-details-profile] collected=8500g, 4 recent requests, profile updated via /users/me");

    console.log("\nALL PHASE 8 BACKEND TESTS PASSED (NO REAL MONEY USED).");
  } finally {
    setSslcommerzTestOverride(null);
    if (userIds.length > 0) {
      await NotificationModel.deleteMany({ recipientId: { $in: userIds } });
    }
    if (requestIds.length > 0) {
      await PaymentModel.deleteMany({ requestId: { $in: requestIds } });
      await RecyclingRecordModel.deleteMany({ requestId: { $in: requestIds } });
      await CollectionRequestModel.deleteMany({ _id: { $in: requestIds } });
    }
    if (centerIds.length > 0) await RecyclingCenterModel.deleteMany({ _id: { $in: centerIds } });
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
    const [remNotif, remPay, remRec, remReq, remCtr, remCat, remArea, remUser] = await Promise.all([
      NotificationModel.countDocuments(),
      PaymentModel.countDocuments(),
      RecyclingRecordModel.countDocuments(),
      CollectionRequestModel.countDocuments(),
      RecyclingCenterModel.countDocuments({ _id: { $in: centerIds } }),
      WasteCategoryModel.countDocuments({ _id: { $in: catIds } }),
      ServiceAreaModel.countDocuments({ _id: { $in: areaIds } }),
      db.collection("user").countDocuments({ email: { $in: emails } }),
    ]);
    console.log(
      `CLEANUP [atlas] notifs=${remNotif}, payments=${remPay}, recs=${remRec}, reqs=${remReq}, ctrs=${remCtr}, cats=${remCat}, areas=${remArea}, users=${remUser}`
    );
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => mock.server.close(() => resolve()));
    await disconnectFromDatabase();
  }
}

void main().catch((err) => {
  console.error("Phase 8 verification FAILED:", sanitizeErrorMessage(err));
  process.exit(1);
});
