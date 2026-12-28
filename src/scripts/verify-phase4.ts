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
import {
  calculateLineFeeMinor,
  getDhakaTodayDateString,
  gramsToKgString,
  isValidCalendarDateString,
  kgInputToGrams,
} from "../lib/weight.ts";
import { ServiceAreaModel } from "../modules/area/area.model.ts";
import { WasteCategoryModel } from "../modules/category/category.model.ts";
import { CollectionRequestModel } from "../modules/collection-request/collection-request.model.ts";
import { UserModel } from "../modules/user/user.model.ts";

interface HttpRes {
  status: number;
  headers: Headers;
  body: Record<string, unknown>;
}

async function reqJson(url: string, init: RequestInit = {}): Promise<HttpRes> {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, headers: res.headers, body };
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + days));
  return dt.toISOString().slice(0, 10);
}

async function signUpAndGetToken(
  baseUrl: string,
  email: string,
  password: string,
  name: string,
  phone: string
): Promise<{ userId: string; token: string; cookie: string }> {
  const signupRes = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ email, password, name, phone }),
  });
  assert.equal(signupRes.status, 200, `Signup failed for ${email}`);
  const setCookie = signupRes.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const data = (await signupRes.json()) as { user: { id: string } };

  const tokenRes = await fetch(`${baseUrl}/api/auth/token`, {
    method: "GET",
    headers: { Cookie: setCookie, Origin: "http://localhost:3000" },
  });
  assert.equal(tokenRes.status, 200, `Token failed for ${email}`);
  const tokenData = (await tokenRes.json()) as { token: string };
  assert.ok(tokenData.token);

  return { userId: data.user.id, token: tokenData.token, cookie: setCookie };
}

async function getTokenForCookie(baseUrl: string, cookie: string): Promise<string> {
  const tokenRes = await fetch(`${baseUrl}/api/auth/token`, {
    method: "GET",
    headers: { Cookie: cookie, Origin: "http://localhost:3000" },
  });
  assert.equal(tokenRes.status, 200, "Failed to mint refreshed JWT");
  const tokenData = (await tokenRes.json()) as { token: string };
  return tokenData.token;
}

async function main() {
  // 1. Pure unit math & Asia/Dhaka date tests
  assert.equal(kgInputToGrams("0.01"), 10);
  assert.equal(kgInputToGrams("0.333"), 333);
  assert.equal(kgInputToGrams("10000"), 10_000_000);
  assert.equal(kgInputToGrams("1.2345"), null);
  assert.equal(kgInputToGrams("-1"), null);
  assert.equal(gramsToKgString(1500), "1.5");
  assert.equal(gramsToKgString(10), "0.01");
  // 0.333 kg * BDT 15.50/kg (1550 paisa) = 516.15 -> half-up 516 paisa
  assert.equal(calculateLineFeeMinor(333, 1550), 516);
  // 0.500 kg * 1001 paisa = 500.5 -> half-up 501 paisa
  assert.equal(calculateLineFeeMinor(500, 1001), 501);
  assert.equal(isValidCalendarDateString("2026-02-31"), false);
  const dhakaToday = getDhakaTodayDateString();
  const yesterday = addDays(dhakaToday, -1);
  const tomorrow = addDays(dhakaToday, 1);
  console.log(`PASS [unit-math-date] dhakaToday=${dhakaToday}, halfUp=516/501`);

  const { db, client } = await connectToDatabase();
  await Promise.all([
    UserModel.init(),
    WasteCategoryModel.init(),
    ServiceAreaModel.init(),
    CollectionRequestModel.init(),
  ]);
  const auth = initAuth(db, client);
  const app = createApp(auth);

  const server = http.createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 5077;
  const baseUrl = `http://localhost:${port}`;

  const stamp = Date.now();
  const qaEmails = [
    `qa-p4-cust-a-${stamp}@example.com`,
    `qa-p4-cust-b-${stamp}@example.com`,
    `qa-p4-op-${stamp}@example.com`,
    `qa-p4-admin-${stamp}@example.com`,
  ];
  const createdUserIds: Types.ObjectId[] = [];
  const createdCatIds: Types.ObjectId[] = [];
  const createdAreaIds: Types.ObjectId[] = [];
  const createdRequestIds: Types.ObjectId[] = [];
  const initialRequestCount = await CollectionRequestModel.countDocuments();

  try {
    // Seed temp users (never touch permanent Admin)
    const custA = await signUpAndGetToken(baseUrl, qaEmails[0]!, "TempPass#1234", "QA Customer A", "01700000001");
    const custB = await signUpAndGetToken(baseUrl, qaEmails[1]!, "TempPass#1234", "QA Customer B", "01700000002");
    const opUser = await signUpAndGetToken(baseUrl, qaEmails[2]!, "TempPass#1234", "QA Operator", "01700000003");
    const adminUser = await signUpAndGetToken(baseUrl, qaEmails[3]!, "TempPass#1234", "QA Temp Admin", "01700000004");
    for (const u of [custA, custB, opUser, adminUser]) {
      createdUserIds.push(new Types.ObjectId(u.userId));
    }
    await UserModel.updateOne({ _id: opUser.userId }, { $set: { role: "OPERATOR" } });
    await UserModel.updateOne({ _id: adminUser.userId }, { $set: { role: "ADMIN" } });
    const opToken = await getTokenForCookie(baseUrl, opUser.cookie);
    const adminToken = await getTokenForCookie(baseUrl, adminUser.cookie);

    // Seed temp categories & areas
    const activeCat1 = await WasteCategoryModel.create({
      name: `QA P4 Plastic ${stamp}`,
      slug: `qa-p4-plastic-${stamp}`,
      description: "Clean PET and HDPE bottles.",
      acceptedExamples: ["PET bottles", "HDPE jugs"],
      imageUrl: "https://example.com/qa-plastic.png",
      imagePublicId: null,
      pricePerKgMinor: 1550, // BDT 15.50/kg
      isActive: true,
      createdBy: new Types.ObjectId(adminUser.userId),
    });
    const activeCat2 = await WasteCategoryModel.create({
      name: `QA P4 Paper ${stamp}`,
      slug: `qa-p4-paper-${stamp}`,
      description: "Dry cardboard and paper.",
      acceptedExamples: ["Cardboard", "Newspapers"],
      imageUrl: "https://example.com/qa-paper.png",
      imagePublicId: null,
      pricePerKgMinor: 800, // BDT 8.00/kg
      isActive: true,
      createdBy: new Types.ObjectId(adminUser.userId),
    });
    const inactiveCat = await WasteCategoryModel.create({
      name: `QA P4 Inactive ${stamp}`,
      slug: `qa-p4-inactive-${stamp}`,
      description: "Inactive test category.",
      acceptedExamples: ["None"],
      imageUrl: "https://example.com/qa-inactive.png",
      imagePublicId: null,
      pricePerKgMinor: 1000,
      isActive: false,
      createdBy: new Types.ObjectId(adminUser.userId),
    });
    createdCatIds.push(activeCat1._id, activeCat2._id, inactiveCat._id);

    const activeArea = await ServiceAreaModel.create({
      name: `QA P4 Area ${stamp}`,
      city: "Dhaka",
      description: "Active QA service area.",
      isActive: true,
      createdBy: new Types.ObjectId(adminUser.userId),
    });
    const inactiveArea = await ServiceAreaModel.create({
      name: `QA P4 Inactive Area ${stamp}`,
      city: "Dhaka",
      description: "Inactive QA service area.",
      isActive: false,
      createdBy: new Types.ObjectId(adminUser.userId),
    });
    createdAreaIds.push(activeArea._id, inactiveArea._id);

    // 2. Auth & RBAC checks
    const unauth = await reqJson(`${baseUrl}/api/v1/requests/my`);
    assert.equal(unauth.status, 401);
    const adminCreate = await reqJson(`${baseUrl}/api/v1/requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(adminCreate.status, 403);
    const opOverview = await reqJson(`${baseUrl}/api/v1/customer/overview`, {
      headers: { Authorization: `Bearer ${opToken}` },
    });
    assert.equal(opOverview.status, 403);

    // Customer cannot upload collection proofs
    const proofForm = new FormData();
    const tinyPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    proofForm.append("image", new Blob([tinyPng], { type: "image/png" }), "proof.png");
    proofForm.append("folder", "proofs");
    const proofUpload = await fetch(`${baseUrl}/api/v1/uploads/image`, {
      method: "POST",
      headers: { Authorization: `Bearer ${custA.token}` },
      body: proofForm,
    });
    assert.equal(proofUpload.status, 403);
    console.log("PASS [rbac-upload] 401 unauth, 403 admin/op on customer routes, 403 customer proof upload");

    // 3. Strict validation & injection rejections
    const baseValidBody = {
      items: [{ categoryId: activeCat1._id.toHexString(), estimatedWeightKg: "0.333" }],
      areaId: activeArea._id.toHexString(),
      pickupAddress: "House 12, Road 4, QA Block",
      preferredPickupDate: tomorrow,
      preferredTimeSlot: "09:00-12:00",
    };
    const postAsA = (body: unknown) =>
      reqJson(`${baseUrl}/api/v1/requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${custA.token}` },
        body: JSON.stringify(body),
      });

    assert.equal((await postAsA({ ...baseValidBody, requestStatus: "PAID" })).status, 400);
    assert.equal((await postAsA({ ...baseValidBody, paymentStatus: "PAID" })).status, 400);
    assert.equal((await postAsA({ ...baseValidBody, operatorId: opUser.userId })).status, 400);
    assert.equal((await postAsA({ ...baseValidBody, finalFeeMinor: 100 })).status, 400);
    assert.equal((await postAsA({
      ...baseValidBody,
      items: [{ categoryId: activeCat1._id.toHexString(), estimatedWeightKg: "1", unitPricePerKgMinor: 0 }],
    })).status, 400);
    assert.equal((await postAsA({
      ...baseValidBody,
      items: [
        { categoryId: activeCat1._id.toHexString(), estimatedWeightKg: "1" },
        { categoryId: activeCat1._id.toHexString(), estimatedWeightKg: "2" },
      ],
    })).status, 400);
    assert.equal((await postAsA({
      ...baseValidBody,
      items: [{ categoryId: activeCat1._id.toHexString(), estimatedWeightKg: "0.005" }],
    })).status, 400);
    assert.equal((await postAsA({
      ...baseValidBody,
      items: [{ categoryId: activeCat1._id.toHexString(), estimatedWeightKg: "10000.01" }],
    })).status, 400);
    assert.equal((await postAsA({
      ...baseValidBody,
      items: [{ categoryId: activeCat1._id.toHexString(), estimatedWeightKg: "1.2345" }],
    })).status, 400);
    assert.equal((await postAsA({ ...baseValidBody, preferredPickupDate: yesterday })).status, 400);
    assert.equal((await postAsA({ ...baseValidBody, preferredPickupDate: "2026-02-31" })).status, 400);
    assert.equal((await postAsA({
      ...baseValidBody,
      items: [{ categoryId: inactiveCat._id.toHexString(), estimatedWeightKg: "1" }],
    })).status, 400);
    assert.equal((await postAsA({ ...baseValidBody, areaId: inactiveArea._id.toHexString() })).status, 400);
    console.log("PASS [validation-security] all 13 malformed/injected/inactive payloads rejected with 400");

    // 4. Valid multi-category request creation + snapshots + exact BigInt paisa math
    const createMulti = await postAsA({
      items: [
        {
          categoryId: activeCat1._id.toHexString(),
          estimatedWeightKg: "0.333", // 333g * 1550 = 516 paisa
          description: "Rinsed PET bottles",
        },
        {
          categoryId: activeCat2._id.toHexString(),
          estimatedWeightKg: "2.5", // 2500g * 800 = 2000 paisa
          description: "Flattened cardboard",
        },
      ],
      areaId: activeArea._id.toHexString(),
      pickupAddress: "Flat 3B, House 22, QA Road",
      preferredPickupDate: dhakaToday,
      preferredTimeSlot: "12:00-15:00",
      instructions: "Call on arrival.",
    });
    assert.equal(createMulti.status, 201, JSON.stringify(createMulti.body));
    const reqA1 = createMulti.body.request as {
      id: string;
      requestNumber: string;
      requestStatus: string;
      paymentStatus: string;
      totalEstimatedWeightGrams: number;
      estimatedFeeMinor: number;
      estimatedFeeBdt: string;
      statusHistory: { status: string; changedByRole: string }[];
      items: { categoryName: string; unitPricePerKgMinor: number; estimatedLineFeeMinor: number }[];
    };
    createdRequestIds.push(new Types.ObjectId(reqA1.id));
    assert.match(reqA1.requestNumber, /^EC-\d{4}-\d{6}$/);
    assert.equal(reqA1.requestStatus, "REQUESTED");
    assert.equal(reqA1.paymentStatus, "UNPAID");
    assert.equal(reqA1.totalEstimatedWeightGrams, 2833);
    assert.equal(reqA1.estimatedFeeMinor, 2516);
    assert.equal(reqA1.estimatedFeeBdt, "25.16");
    assert.equal(reqA1.statusHistory.length, 1);
    assert.equal(reqA1.statusHistory[0]?.status, "REQUESTED");
    assert.equal(reqA1.statusHistory[0]?.changedByRole, "CUSTOMER");
    console.log(`PASS [create-multi] ${reqA1.requestNumber} weight=2833g fee=2516 paisa (BDT 25.16)`);

    // 5. Concurrent unique request numbers (10 parallel submissions)
    const parallelResults = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        postAsA({
          ...baseValidBody,
          pickupAddress: `Concurrent House ${idx + 1}, QA Lane`,
        })
      )
    );
    const seqNumbers = new Set<string>();
    for (const r of parallelResults) {
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const doc = r.body.request as { id: string; requestNumber: string };
      createdRequestIds.push(new Types.ObjectId(doc.id));
      seqNumbers.add(doc.requestNumber);
    }
    assert.equal(seqNumbers.size, 10);
    console.log("PASS [concurrency] 10 parallel requests produced 10 unique sequential numbers");

    // 6. Snapshot immutability after category price/name change
    await WasteCategoryModel.updateOne(
      { _id: activeCat1._id },
      { $set: { pricePerKgMinor: 9900, name: `QA P4 Renamed ${stamp}` } }
    );
    const refetchA1 = await reqJson(`${baseUrl}/api/v1/requests/my/${reqA1.id}`, {
      headers: { Authorization: `Bearer ${custA.token}` },
    });
    assert.equal(refetchA1.status, 200);
    const snapReq = refetchA1.body.request as typeof reqA1;
    assert.equal(snapReq.items[0]?.unitPricePerKgMinor, 1550);
    assert.equal(snapReq.estimatedFeeMinor, 2516);
    assert.equal(snapReq.items[0]?.categoryName, `QA P4 Plastic ${stamp}`);
    console.log("PASS [snapshot-immutability] price and name edits did not affect saved request");

    // 7. Phase 2 reference-guard blocks delete of referenced category/area
    const delCat = await reqJson(`${baseUrl}/api/v1/admin/categories/${activeCat1._id.toHexString()}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delCat.status, 409);
    const delArea = await reqJson(`${baseUrl}/api/v1/admin/areas/${activeArea._id.toHexString()}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delArea.status, 409);
    console.log("PASS [reference-guard] 409 RESOURCE_IN_USE on category and area delete");

    // 8. Cross-customer IDOR protection
    const bCreate = await reqJson(`${baseUrl}/api/v1/requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${custB.token}` },
      body: JSON.stringify(baseValidBody),
    });
    assert.equal(bCreate.status, 201);
    const reqB1 = bCreate.body.request as { id: string; requestNumber: string };
    createdRequestIds.push(new Types.ObjectId(reqB1.id));

    const bReadsA = await reqJson(`${baseUrl}/api/v1/requests/my/${reqA1.id}`, {
      headers: { Authorization: `Bearer ${custB.token}` },
    });
    assert.equal(bReadsA.status, 404);
    const bCancelsA = await reqJson(`${baseUrl}/api/v1/requests/my/${reqA1.id}/cancel`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${custB.token}` },
      body: JSON.stringify({ reason: "IDOR attempt" }),
    });
    assert.equal(bCancelsA.status, 404);
    console.log("PASS [idor-protection] Customer B received 404 reading/cancelling Customer A request");

    // 9. Search, filter, sort, pagination
    const listPage1 = await reqJson(
      `${baseUrl}/api/v1/requests/my?page=1&pageSize=5&sortBy=createdAt&sortOrder=desc`,
      { headers: { Authorization: `Bearer ${custA.token}` } }
    );
    assert.equal(listPage1.status, 200);
    assert.equal((listPage1.body.data as unknown[]).length, 5);
    assert.equal((listPage1.body.pagination as { totalItems: number }).totalItems, 11);

    const searchRes = await reqJson(
      `${baseUrl}/api/v1/requests/my?search=${encodeURIComponent(reqA1.requestNumber)}`,
      { headers: { Authorization: `Bearer ${custA.token}` } }
    );
    assert.equal(searchRes.status, 200);
    assert.equal((searchRes.body.data as unknown[]).length, 1);
    console.log("PASS [search-pagination] pageSize=5 total=11, exact requestNumber search=1");

    // 10. Atomic cancellation matrix across all 9 statuses
    const cancelIds = createdRequestIds.slice(1, 10); // 9 of Customer A's parallel requests
    const cancellable = ["REQUESTED", "APPROVED", "SCHEDULED"] as const;
    const nonCancellable = [
      "COLLECTED",
      "AWAITING_PAYMENT",
      "PAID",
      "COMPLETED",
      "REJECTED",
      "CANCELLED",
    ] as const;

    for (let i = 0; i < cancellable.length; i++) {
      const id = cancelIds[i]!;
      await CollectionRequestModel.updateOne({ _id: id }, { $set: { requestStatus: cancellable[i] } });
      const res = await reqJson(`${baseUrl}/api/v1/requests/my/${id.toHexString()}/cancel`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${custA.token}` },
        body: JSON.stringify({ reason: `Cancel from ${cancellable[i]}` }),
      });
      assert.equal(res.status, 200, `Expected cancel allowed from ${cancellable[i]}`);
      const cReq = res.body.request as { requestStatus: string; paymentStatus: string; statusHistory: { status: string }[] };
      assert.equal(cReq.requestStatus, "CANCELLED");
      assert.equal(cReq.paymentStatus, "UNPAID");
      assert.equal(cReq.statusHistory[cReq.statusHistory.length - 1]?.status, "CANCELLED");
    }

    for (let i = 0; i < nonCancellable.length; i++) {
      const id = cancelIds[3 + i]!;
      await CollectionRequestModel.updateOne({ _id: id }, { $set: { requestStatus: nonCancellable[i] } });
      const res = await reqJson(`${baseUrl}/api/v1/requests/my/${id.toHexString()}/cancel`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${custA.token}` },
        body: JSON.stringify({ reason: "Should fail" }),
      });
      assert.equal(res.status, 409, `Expected 409 cancelling ${nonCancellable[i]}`);
    }
    console.log("PASS [cancel-matrix] allowed on REQUESTED/APPROVED/SCHEDULED, 409 on all other 6 statuses");

    // 11. Overview aggregation (strictly Customer A, zero paid amount without LIVE payments,
    // actual collected weight counted via collectedAt + totalActualWeightGrams)
    await CollectionRequestModel.updateOne(
      { _id: cancelIds[3]! },
      {
        $set: {
          collectedAt: new Date(),
          totalActualWeightGrams: 1200,
          requestStatus: "CANCELLED", // simulates CANCEL_ZERO_FEE collected waste
        },
      }
    );
    await CollectionRequestModel.updateOne(
      { _id: cancelIds[6]! },
      { $set: { collectedAt: new Date(), totalActualWeightGrams: 3000 } }
    );
    const overviewRes = await reqJson(`${baseUrl}/api/v1/customer/overview`, {
      headers: { Authorization: `Bearer ${custA.token}` },
    });
    assert.equal(overviewRes.status, 200);
    const ov = overviewRes.body.overview as {
      totalRequests: number;
      pendingRequests: number;
      completedCollections: number;
      totalWasteCollectedGrams: number;
      totalWasteCollectedKg: string;
      totalAmountPaidMinor: number;
      totalAmountPaidBdt: string;
      recentRequests: unknown[];
    };
    assert.equal(ov.totalRequests, 11);
    assert.equal(ov.pendingRequests, 2); // reqA1 + 1 untouched parallel request
    assert.equal(ov.completedCollections, 1);
    assert.equal(ov.totalWasteCollectedGrams, 4200); // 1200 (zero-fee collected) + 3000 (completed)
    assert.equal(ov.totalWasteCollectedKg, "4.2");
    assert.equal(ov.totalAmountPaidMinor, 0); // NEVER inferred from PAID requestStatus
    assert.equal(ov.totalAmountPaidBdt, "0.00");
    assert.equal(ov.recentRequests.length, 5);
    console.log("PASS [overview-aggregation] counts=11, collected=4.2kg (incl. zero-fee), paid=BDT 0.00");

    console.log("\nALL PHASE 4 BACKEND TESTS PASSED.");
  } finally {
    if (createdRequestIds.length > 0) {
      await CollectionRequestModel.deleteMany({ _id: { $in: createdRequestIds } });
    }
    if (createdCatIds.length > 0) {
      await WasteCategoryModel.deleteMany({ _id: { $in: createdCatIds } });
    }
    if (createdAreaIds.length > 0) {
      await ServiceAreaModel.deleteMany({ _id: { $in: createdAreaIds } });
    }
    if (createdUserIds.length > 0) {
      await db.collection("session").deleteMany({ userId: { $in: createdUserIds } });
      await db.collection("account").deleteMany({ userId: { $in: createdUserIds } });
      await db.collection("user").deleteMany({ _id: { $in: createdUserIds } });
    }
    // Reset counter doc only if collectionRequests was empty before QA and is empty again.
    if (initialRequestCount === 0 && (await CollectionRequestModel.countDocuments()) === 0) {
      await db
        .collection<{ _id: string }>("counters")
        .deleteMany({ _id: { $regex: "^collectionRequest:" } });
    }
    const [remReqs, remCats, remAreas, remQaUsers] = await Promise.all([
      CollectionRequestModel.countDocuments(),
      WasteCategoryModel.countDocuments({ _id: { $in: createdCatIds } }),
      ServiceAreaModel.countDocuments({ _id: { $in: createdAreaIds } }),
      db.collection("user").countDocuments({ email: { $in: qaEmails } }),
    ]);
    console.log(
      `CLEANUP [atlas] remainingRequests=${remReqs}, remainingQaCats=${remCats}, remainingQaAreas=${remAreas}, remainingQaUsers=${remQaUsers}`
    );
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await disconnectFromDatabase();
  }
}

void main().catch((err) => {
  console.error("Phase 4 verification FAILED:", sanitizeErrorMessage(err));
  process.exit(1);
});
