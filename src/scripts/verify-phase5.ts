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
import { UserModel } from "../modules/user/user.model.ts";

interface HttpRes {
  status: number;
  body: Record<string, unknown>;
}

async function reqJson(url: string, init: RequestInit = {}): Promise<HttpRes> {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body };
}

async function signUp(
  baseUrl: string,
  email: string,
  password: string,
  name: string,
  phone: string
): Promise<{ userId: string; cookie: string; token: string }> {
  const signupRes = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ email, password, name, phone }),
  });
  assert.equal(signupRes.status, 200, `Signup failed for ${email}`);
  const cookie = signupRes.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const data = (await signupRes.json()) as { user: { id: string } };
  const tokenRes = await fetch(`${baseUrl}/api/auth/token`, {
    headers: { Cookie: cookie, Origin: "http://localhost:3000" },
  });
  const tokenData = (await tokenRes.json()) as { token: string };
  return { userId: data.user.id, cookie, token: tokenData.token };
}

async function mintToken(baseUrl: string, cookie: string): Promise<string> {
  const tokenRes = await fetch(`${baseUrl}/api/auth/token`, {
    headers: { Cookie: cookie, Origin: "http://localhost:3000" },
  });
  assert.equal(tokenRes.status, 200);
  const data = (await tokenRes.json()) as { token: string };
  return data.token;
}

async function main() {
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
  const port = typeof addr === "object" && addr ? addr.port : 5088;
  const baseUrl = `http://localhost:${port}`;

  const stamp = Date.now();
  const emails = [
    `qa-p5-admin-${stamp}@example.com`,
    `qa-p5-cust-${stamp}@example.com`,
    `qa-p5-op1-${stamp}@example.com`,
    `qa-p5-op2-${stamp}@example.com`,
    `qa-p5-op-inactive-${stamp}@example.com`,
  ];
  const userIds: Types.ObjectId[] = [];
  const catIds: Types.ObjectId[] = [];
  const areaIds: Types.ObjectId[] = [];
  const requestIds: Types.ObjectId[] = [];
  const initialRequestCount = await CollectionRequestModel.countDocuments();

  try {
    const admin = await signUp(baseUrl, emails[0]!, "TempPass#1234", "QA P5 Admin", "01700001001");
    const cust = await signUp(baseUrl, emails[1]!, "TempPass#1234", `Rafiq Customer ${stamp}`, "01700001002");
    const op1 = await signUp(baseUrl, emails[2]!, "TempPass#1234", "QA Operator One", "01700001003");
    const op2 = await signUp(baseUrl, emails[3]!, "TempPass#1234", "QA Operator Two", "01700001004");
    const opInactive = await signUp(baseUrl, emails[4]!, "TempPass#1234", "QA Operator Inactive", "01700001005");
    for (const u of [admin, cust, op1, op2, opInactive]) {
      userIds.push(new Types.ObjectId(u.userId));
    }

    await UserModel.updateOne({ _id: admin.userId }, { $set: { role: "ADMIN" } });
    await UserModel.updateOne({ _id: op1.userId }, { $set: { role: "OPERATOR" } });
    await UserModel.updateOne({ _id: op2.userId }, { $set: { role: "OPERATOR" } });
    await UserModel.updateOne(
      { _id: opInactive.userId },
      { $set: { role: "OPERATOR", isActive: false } }
    );

    const adminToken = await mintToken(baseUrl, admin.cookie);
    const op1Token = await mintToken(baseUrl, op1.cookie);
    const dhakaToday = getDhakaTodayDateString();

    const cat = await WasteCategoryModel.create({
      name: `QA P5 Cat ${stamp}`,
      slug: `qa-p5-cat-${stamp}`,
      description: "Temp P5 category",
      acceptedExamples: ["PET bottles"],
      imageUrl: "https://example.com/qa-p5.png",
      imagePublicId: null,
      pricePerKgMinor: 1200,
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    const area = await ServiceAreaModel.create({
      name: `QA P5 Area ${stamp}`,
      city: "Dhaka",
      description: "Temp P5 area",
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    catIds.push(cat._id);
    areaIds.push(area._id);

    const createCustReq = async (address: string) => {
      const r = await reqJson(`${baseUrl}/api/v1/requests`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cust.token}`,
        },
        body: JSON.stringify({
          items: [{ categoryId: cat._id.toHexString(), estimatedWeightKg: "2" }],
          areaId: area._id.toHexString(),
          pickupAddress: address,
          preferredPickupDate: dhakaToday,
          preferredTimeSlot: "09:00-12:00",
        }),
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const doc = r.body.request as { id: string; requestNumber: string };
      requestIds.push(new Types.ObjectId(doc.id));
      return doc;
    };

    const rApprove = await createCustReq("House 1, QA P5 Approve");
    const rReject = await createCustReq("House 2, QA P5 Reject");
    const rCancel = await createCustReq("House 3, QA P5 Cancel");
    const rRace = await createCustReq("House 4, QA P5 Race");
    const rMatrix = await createCustReq("House 5, QA P5 Matrix");

    const adminHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${adminToken}`,
    };

    // 1. Auth & RBAC + Option A (no DELETE route)
    assert.equal((await reqJson(`${baseUrl}/api/v1/admin/requests`)).status, 401);
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/admin/requests`, {
        headers: { Authorization: `Bearer ${cust.token}` },
      })).status,
      403
    );
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/admin/requests`, {
        headers: { Authorization: `Bearer ${op1Token}` },
      })).status,
      403
    );
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/admin/requests/${rApprove.id}`, {
        method: "DELETE",
        headers: adminHeaders,
      })).status,
      404
    );
    console.log("PASS [rbac-no-delete] 401 unauth, 403 cust/op, 404 DELETE (Option A)");

    // 2. Strict Zod validation
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/admin/requests/${rApprove.id}/approve`, {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ operatorId: op1.userId, paymentStatus: "PAID" }),
      })).status,
      400
    );
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/admin/requests/${rReject.id}/reject`, {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ reason: "No" }),
      })).status,
      400
    );
    console.log("PASS [zod-strict] injected paymentStatus=400, short reject reason=400");

    // 3. Approve rejects inactive Operator / Customer ID; succeeds with active Operator
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/admin/requests/${rApprove.id}/approve`, {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ operatorId: opInactive.userId }),
      })).status,
      400
    );
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/admin/requests/${rApprove.id}/approve`, {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ operatorId: cust.userId }),
      })).status,
      400
    );
    const approveOk = await reqJson(
      `${baseUrl}/api/v1/admin/requests/${rApprove.id}/approve`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ operatorId: op1.userId, note: "Verified area & stock." }),
      }
    );
    assert.equal(approveOk.status, 200, JSON.stringify(approveOk.body));
    const approvedDoc = approveOk.body.request as {
      requestStatus: string;
      paymentStatus: string;
      operator: { id: string; name: string; email: string } | null;
      statusHistory: { status: string; changedByRole: string }[];
    };
    assert.equal(approvedDoc.requestStatus, "APPROVED");
    assert.equal(approvedDoc.paymentStatus, "UNPAID");
    assert.equal(approvedDoc.operator?.id, op1.userId);
    assert.equal(approvedDoc.statusHistory.at(-1)?.changedByRole, "ADMIN");
    console.log("PASS [approve-assign] rejects inactive/non-op, approves active op1, keeps UNPAID");

    // 4. Customer view hides Operator email
    const custView = await reqJson(`${baseUrl}/api/v1/requests/my/${rApprove.id}`, {
      headers: { Authorization: `Bearer ${cust.token}` },
    });
    assert.equal(custView.status, 200);
    const custOp = (custView.body.request as { operator: Record<string, unknown> }).operator;
    assert.equal(custOp.name, "QA Operator One");
    assert.equal("email" in custOp, false);
    console.log("PASS [customer-privacy] Customer sees assigned Operator name/phone without email");

    // 5. Phase 2 reference-guard blocks deleting assigned Operator & counts stats
    const delOp = await reqJson(`${baseUrl}/api/v1/admin/operators/${op1.userId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delOp.status, 409);
    const opStats = await reqJson(`${baseUrl}/api/v1/admin/operators/${op1.userId}/stats`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(opStats.status, 200);
    assert.equal((opStats.body.stats as { assignedRequests: number }).assignedRequests, 1);
    console.log("PASS [reference-guard-op] 409 RESOURCE_IN_USE deleting assigned op1, assignedRequests=1");

    // 6. Option B reassignment on APPROVED and SCHEDULED
    const sameOp = await reqJson(`${baseUrl}/api/v1/admin/requests/${rApprove.id}/reassign`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ operatorId: op1.userId }),
    });
    assert.equal(sameOp.status, 400);

    const reassignApproved = await reqJson(
      `${baseUrl}/api/v1/admin/requests/${rApprove.id}/reassign`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ operatorId: op2.userId, reason: "Route balance" }),
      }
    );
    assert.equal(reassignApproved.status, 200);
    assert.equal((reassignApproved.body.request as { requestStatus: string }).requestStatus, "APPROVED");

    // Simulate Operator scheduling (Phase 6), then test Option B reassign reset!
    await CollectionRequestModel.updateOne(
      { _id: rApprove.id },
      {
        $set: {
          requestStatus: "SCHEDULED",
          scheduledPickupDate: dhakaToday,
          scheduledTimeSlot: "15:00-18:00",
        },
      }
    );
    const reassignScheduled = await reqJson(
      `${baseUrl}/api/v1/admin/requests/${rApprove.id}/reassign`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ operatorId: op1.userId, reason: "Operator leave" }),
      }
    );
    assert.equal(reassignScheduled.status, 200, JSON.stringify(reassignScheduled.body));
    const resetDoc = reassignScheduled.body.request as {
      requestStatus: string;
      paymentStatus: string;
      scheduledPickupDate: string | null;
      scheduledTimeSlot: string | null;
      pickupAddress: string;
      preferredPickupDate: string;
      operator: { id: string } | null;
      statusHistory: { note: string | null }[];
    };
    assert.equal(resetDoc.requestStatus, "APPROVED");
    assert.equal(resetDoc.paymentStatus, "UNPAID");
    assert.equal(resetDoc.scheduledPickupDate, null);
    assert.equal(resetDoc.scheduledTimeSlot, null);
    assert.equal(resetDoc.pickupAddress, "House 1, QA P5 Approve");
    assert.equal(resetDoc.preferredPickupDate, dhakaToday);
    assert.equal(resetDoc.operator?.id, op1.userId);
    assert.ok(String(resetDoc.statusHistory.at(-1)?.note ?? "").includes("schedule cleared"));
    console.log("PASS [reassign-option-b] SCHEDULED->APPROVED reset schedule, preserved address/preferredDate, audited");

    // 7. Search (by requestNumber AND Customer name) + independent filters
    const byNum = await reqJson(
      `${baseUrl}/api/v1/admin/requests?search=${encodeURIComponent(rReject.requestNumber)}`,
      { headers: adminHeaders }
    );
    assert.equal((byNum.body.data as unknown[]).length, 1);
    const byName = await reqJson(
      `${baseUrl}/api/v1/admin/requests?search=${encodeURIComponent(`Rafiq Customer ${stamp}`)}`,
      { headers: adminHeaders }
    );
    assert.equal((byName.body.data as unknown[]).length, 5);
    const byFilter = await reqJson(
      `${baseUrl}/api/v1/admin/requests?requestStatus=APPROVED&paymentStatus=UNPAID`,
      { headers: adminHeaders }
    );
    assert.equal((byFilter.body.data as unknown[]).length, 1);
    const byPaid = await reqJson(
      `${baseUrl}/api/v1/admin/requests?requestStatus=APPROVED&paymentStatus=PAID`,
      { headers: adminHeaders }
    );
    assert.equal((byPaid.body.data as unknown[]).length, 0);
    console.log("PASS [search-filters] requestNumber=1, customerName=5, APPROVED+UNPAID=1, APPROVED+PAID=0");

    // 8. Reject on SCHEDULED (line 430 pre-collection rule) + Cancel by Admin
    await CollectionRequestModel.updateOne(
      { _id: rReject.id },
      { $set: { requestStatus: "SCHEDULED" } }
    );
    const rejRes = await reqJson(`${baseUrl}/api/v1/admin/requests/${rReject.id}/reject`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ reason: "Outside vehicle route window" }),
    });
    assert.equal(rejRes.status, 200);
    assert.equal((rejRes.body.request as { requestStatus: string }).requestStatus, "REJECTED");
    assert.equal((rejRes.body.request as { paymentStatus: string }).paymentStatus, "UNPAID");

    const cancelRes = await reqJson(`${baseUrl}/api/v1/admin/requests/${rCancel.id}/cancel`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ reason: "Duplicate submission" }),
    });
    assert.equal(cancelRes.status, 200);
    assert.equal((cancelRes.body.request as { requestStatus: string }).requestStatus, "CANCELLED");

    // Post-collection guard (COLLECTED -> 409 on approve/reject/reassign/cancel)
    await CollectionRequestModel.updateOne(
      { _id: rMatrix.id },
      { $set: { requestStatus: "COLLECTED" } }
    );
    for (const [ep, body] of [
      ["approve", { operatorId: op1.userId }],
      ["reject", { reason: "Too late to reject" }],
      ["reassign", { operatorId: op2.userId }],
      ["cancel", { reason: "Too late to cancel" }],
    ] as const) {
      const blocked = await reqJson(`${baseUrl}/api/v1/admin/requests/${rMatrix.id}/${ep}`, {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify(body),
      });
      assert.equal(blocked.status, 409, `Expected 409 on COLLECTED ${ep}`);
    }
    console.log("PASS [reject-cancel-guards] SCHEDULED reject=200, admin cancel=200, COLLECTED all 4 actions=409");

    // 9. Concurrent Admin reject vs Customer cancel race (mutually exclusive -> exact [200, 409]!)
    const [rejectRace, cancelRace] = await Promise.all([
      reqJson(`${baseUrl}/api/v1/admin/requests/${rRace.id}/reject`, {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ reason: "Concurrent reject race" }),
      }),
      reqJson(`${baseUrl}/api/v1/requests/my/${rRace.id}/cancel`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cust.token}`,
        },
        body: JSON.stringify({ reason: "Concurrent cancel race" }),
      }),
    ]);
    const raceStatuses = [rejectRace.status, cancelRace.status].sort((a, b) => a - b);
    assert.deepEqual(raceStatuses, [200, 409], `Expected [200,409], got ${JSON.stringify(raceStatuses)}`);
    console.log("PASS [concurrency-race] reject vs customer cancel produced [200, 409]");

    console.log("\nALL PHASE 5 BACKEND TESTS PASSED.");
  } finally {
    if (requestIds.length > 0) {
      await CollectionRequestModel.deleteMany({ _id: { $in: requestIds } });
    }
    if (catIds.length > 0) {
      await WasteCategoryModel.deleteMany({ _id: { $in: catIds } });
    }
    if (areaIds.length > 0) {
      await ServiceAreaModel.deleteMany({ _id: { $in: areaIds } });
    }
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
    const [remReqs, remCats, remAreas, remUsers] = await Promise.all([
      CollectionRequestModel.countDocuments(),
      WasteCategoryModel.countDocuments({ _id: { $in: catIds } }),
      ServiceAreaModel.countDocuments({ _id: { $in: areaIds } }),
      db.collection("user").countDocuments({ email: { $in: emails } }),
    ]);
    console.log(
      `CLEANUP [atlas] remainingRequests=${remReqs}, remainingQaCats=${remCats}, remainingQaAreas=${remAreas}, remainingQaUsers=${remUsers}`
    );
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await disconnectFromDatabase();
  }
}

void main().catch((err) => {
  console.error("Phase 5 verification FAILED:", sanitizeErrorMessage(err));
  process.exit(1);
});
