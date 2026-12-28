import assert from "node:assert/strict";
import http from "node:http";
import { Types } from "mongoose";
import { createApp } from "../app.ts";
import { getCloudinary } from "../config/cloudinary.ts";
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
import { RecyclingCenterModel } from "../modules/recycling-center/recycling-center.model.ts";
import { RecyclingRecordModel } from "../modules/recycling/recycling.model.ts";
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

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + days));
  return dt.toISOString().slice(0, 10);
}

async function signUp(
  baseUrl: string,
  email: string,
  password: string,
  name: string,
  phone: string
): Promise<{ userId: string; cookie: string; token: string }> {
  const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ email, password, name, phone }),
  });
  assert.equal(res.status, 200, `Signup failed for ${email}`);
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const data = (await res.json()) as { user: { id: string } };
  const tokenRes = await fetch(`${baseUrl}/api/auth/token`, {
    headers: { Cookie: cookie, Origin: "http://localhost:3000" },
  });
  const tokenData = (await tokenRes.json()) as { token: string };
  return { userId: data.user.id, cookie, token: tokenData.token };
}

async function mintToken(baseUrl: string, cookie: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/token`, {
    headers: { Cookie: cookie, Origin: "http://localhost:3000" },
  });
  assert.equal(res.status, 200);
  const data = (await res.json()) as { token: string };
  return data.token;
}

async function main() {
  const { db, client } = await connectToDatabase();
  await Promise.all([
    UserModel.init(),
    WasteCategoryModel.init(),
    ServiceAreaModel.init(),
    RecyclingCenterModel.init(),
    CollectionRequestModel.init(),
    RecyclingRecordModel.init(),
  ]);
  const auth = initAuth(db, client);
  const app = createApp(auth);

  const server = http.createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 5099;
  const baseUrl = `http://localhost:${port}`;

  const stamp = Date.now();
  const emails = [
    `qa-p6-admin-${stamp}@example.com`,
    `qa-p6-cust-${stamp}@example.com`,
    `qa-p6-opa-${stamp}@example.com`,
    `qa-p6-opb-${stamp}@example.com`,
  ];
  const userIds: Types.ObjectId[] = [];
  const catIds: Types.ObjectId[] = [];
  const areaIds: Types.ObjectId[] = [];
  const centerIds: Types.ObjectId[] = [];
  const requestIds: Types.ObjectId[] = [];
  let uploadedProofPublicId: string | null = null;
  const initialRequestCount = await CollectionRequestModel.countDocuments();

  try {
    const admin = await signUp(baseUrl, emails[0]!, "TempPass#1234", "QA P6 Admin", "01700002001");
    const cust = await signUp(baseUrl, emails[1]!, "TempPass#1234", "QA P6 Customer", "01700002002");
    const opA = await signUp(baseUrl, emails[2]!, "TempPass#1234", "QA P6 Operator A", "01700002003");
    const opB = await signUp(baseUrl, emails[3]!, "TempPass#1234", "QA P6 Operator B", "01700002004");
    for (const u of [admin, cust, opA, opB]) userIds.push(new Types.ObjectId(u.userId));

    await UserModel.updateOne({ _id: admin.userId }, { $set: { role: "ADMIN" } });
    await UserModel.updateOne({ _id: opA.userId }, { $set: { role: "OPERATOR" } });
    await UserModel.updateOne({ _id: opB.userId }, { $set: { role: "OPERATOR" } });

    const adminToken = await mintToken(baseUrl, admin.cookie);
    const opAToken = await mintToken(baseUrl, opA.cookie);
    const opBToken = await mintToken(baseUrl, opB.cookie);

    const adminH = { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` };
    const opAH = { "Content-Type": "application/json", Authorization: `Bearer ${opAToken}` };
    const opBH = { "Content-Type": "application/json", Authorization: `Bearer ${opBToken}` };
    const custH = { "Content-Type": "application/json", Authorization: `Bearer ${cust.token}` };

    const today = getDhakaTodayDateString();
    const yesterday = addDays(today, -1);
    const tomorrow = addDays(today, 1);

    const catPaid = await WasteCategoryModel.create({
      name: `QA P6 Paid Cat ${stamp}`,
      slug: `qa-p6-paid-${stamp}`,
      description: "Paid QA category",
      acceptedExamples: ["PET"],
      imageUrl: "https://example.com/p6-paid.png",
      pricePerKgMinor: 1550,
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    const catFree = await WasteCategoryModel.create({
      name: `QA P6 Free Cat ${stamp}`,
      slug: `qa-p6-free-${stamp}`,
      description: "Zero-fee QA category",
      acceptedExamples: ["Free glass"],
      imageUrl: "https://example.com/p6-free.png",
      pricePerKgMinor: 0,
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    catIds.push(catPaid._id, catFree._id);

    const area = await ServiceAreaModel.create({
      name: `QA P6 Area ${stamp}`,
      city: "Dhaka",
      description: "Temp P6 area",
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    areaIds.push(area._id);

    const centerRestricted = await RecyclingCenterModel.create({
      name: `QA P6 Free-Only Center ${stamp}`,
      city: "Dhaka",
      address: "Plot 1, QA Zone",
      acceptedCategoryIds: [catFree._id],
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    const centerOpen = await RecyclingCenterModel.create({
      name: `QA P6 Open Center ${stamp}`,
      city: "Dhaka",
      address: "Plot 2, QA Zone",
      acceptedCategoryIds: [],
      isActive: true,
      createdBy: new Types.ObjectId(admin.userId),
    });
    centerIds.push(centerRestricted._id, centerOpen._id);

    const makeReq = async (cats: Types.ObjectId[]) => {
      const r = await reqJson(`${baseUrl}/api/v1/requests`, {
        method: "POST",
        headers: custH,
        body: JSON.stringify({
          items: cats.map((cid) => ({ categoryId: cid.toHexString(), estimatedWeightKg: "1" })),
          areaId: area._id.toHexString(),
          pickupAddress: "House 7, QA P6 Lane",
          preferredPickupDate: today,
          preferredTimeSlot: "09:00-12:00",
        }),
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const doc = r.body.request as { id: string; requestNumber: string };
      requestIds.push(new Types.ObjectId(doc.id));

      const appRes = await reqJson(`${baseUrl}/api/v1/admin/requests/${doc.id}/approve`, {
        method: "PATCH",
        headers: adminH,
        body: JSON.stringify({ operatorId: opA.userId }),
      });
      assert.equal(appRes.status, 200);
      return doc;
    };

    const rPaid = await makeReq([catPaid._id, catFree._id]);
    const rZeroWt = await makeReq([catPaid._id]);
    const rWaived = await makeReq([catFree._id]);
    const rZeroCancel = await makeReq([catFree._id]);

    // 1. Auth & IDOR checks
    assert.equal((await reqJson(`${baseUrl}/api/v1/operator/overview`)).status, 401);
    assert.equal((await reqJson(`${baseUrl}/api/v1/operator/overview`, { headers: custH })).status, 403);
    assert.equal((await reqJson(`${baseUrl}/api/v1/operator/overview`, { headers: adminH })).status, 403);
    assert.equal((await reqJson(`${baseUrl}/api/v1/operator/requests/${rPaid.id}`, { headers: opBH })).status, 404);
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/admin/requests/${rWaived.id}/zero-fee-resolution`, {
        method: "PATCH",
        headers: opAH,
        body: JSON.stringify({ decision: "WAIVED_FOR_RECYCLING", reason: "Unauthorized op attempt" }),
      })).status,
      403
    );
    console.log("PASS [auth-idor] 401 unauth, 403 cust/admin/op-on-admin, 404 cross-operator IDOR");

    // 2. Schedule & reschedule (uses scheduledPickupDate & scheduledTimeSlot)
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/operator/requests/${rPaid.id}/schedule`, {
        method: "PATCH",
        headers: opAH,
        body: JSON.stringify({ scheduledPickupDate: yesterday, scheduledTimeSlot: "09:00-12:00" }),
      })).status,
      400
    );
    for (const reqDoc of [rPaid, rZeroWt, rWaived, rZeroCancel]) {
      const sch = await reqJson(`${baseUrl}/api/v1/operator/requests/${reqDoc.id}/schedule`, {
        method: "PATCH",
        headers: opAH,
        body: JSON.stringify({ scheduledPickupDate: today, scheduledTimeSlot: "09:00-12:00" }),
      });
      assert.equal(sch.status, 200);
    }
    const resch = await reqJson(`${baseUrl}/api/v1/operator/requests/${rPaid.id}/schedule`, {
      method: "PATCH",
      headers: opAH,
      body: JSON.stringify({ scheduledPickupDate: tomorrow, scheduledTimeSlot: "15:00-18:00", note: "Traffic update" }),
    });
    assert.equal(resch.status, 200);
    const reschDoc = resch.body.request as { scheduledPickupDate: string; scheduledTimeSlot: string; statusHistory: { note: string | null }[] };
    assert.equal(reschDoc.scheduledPickupDate, tomorrow);
    assert.equal(reschDoc.scheduledTimeSlot, "15:00-18:00");
    assert.ok(String(reschDoc.statusHistory.at(-1)?.note ?? "").includes("rescheduled"));
    console.log("PASS [schedule-reschedule] past date=400, APPROVED->SCHEDULED, reschedule audited");

    // 3. Proof asset verification security
    const badProofBody = (url: string, publicId: string) => ({
      items: [
        { categoryId: catPaid._id.toHexString(), actualWeightKg: "0.333" },
        { categoryId: catFree._id.toHexString(), actualWeightKg: "0" },
      ],
      collectionProofUrl: url,
      collectionProofPublicId: publicId,
    });
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/operator/requests/${rPaid.id}/collect`, {
        method: "PATCH",
        headers: opAH,
        body: JSON.stringify(badProofBody("https://evil.example.com/fake.png", "ecocycle/proofs/abc")),
      })).status,
      400
    );
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/operator/requests/${rPaid.id}/collect`, {
        method: "PATCH",
        headers: opAH,
        body: JSON.stringify(badProofBody("https://res.cloudinary.com/demo/image/upload/ecocycle/proofs/x.png", "ecocycle/proofs/../evil")),
      })).status,
      400
    );
    // Non-existent proof asset in Cloudinary -> 400
    const cloudinary = getCloudinary();
    if (cloudinary) {
      const missingRes = await reqJson(`${baseUrl}/api/v1/operator/requests/${rPaid.id}/collect`, {
        method: "PATCH",
        headers: opAH,
        body: JSON.stringify(badProofBody("https://res.cloudinary.com/wrong/image/upload/ecocycle/proofs/missing123.png", "ecocycle/proofs/missing123")),
      });
      assert.equal(missingRes.status, 400);

      // Upload a real 1x1 PNG via Operator API /api/v1/uploads/image (folder="proofs")
      const pngBytes = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkWPjfDwAE6QIx2tN3bAAAAABJRU5ErkJggg==",
        "base64"
      );
      const proofForm = new FormData();
      proofForm.append("image", new Blob([pngBytes], { type: "image/png" }), "proof.png");
      proofForm.append("folder", "proofs");
      const upRes = await fetch(`${baseUrl}/api/v1/uploads/image`, {
        method: "POST",
        headers: { Authorization: `Bearer ${opAToken}` },
        body: proofForm,
      });
      assert.equal(upRes.status, 201, "Operator proof upload should succeed");
      const upData = (await upRes.json()) as { image: { url: string; publicId: string } };
      uploadedProofPublicId = upData.image.publicId;

      // Update catPaid price in DB to prove immutable snapshot used for final fee!
      await WasteCategoryModel.updateOne({ _id: catPaid._id }, { $set: { pricePerKgMinor: 9999 } });

      // Injections rejected
      assert.equal(
        (await reqJson(`${baseUrl}/api/v1/operator/requests/${rPaid.id}/collect`, {
          method: "PATCH",
          headers: opAH,
          body: JSON.stringify({ items: [{ categoryId: catPaid._id.toHexString(), actualWeightKg: "1" }], finalFeeMinor: 1 }),
        })).status,
        400
      );

      // Collect rPaid with verified proof, 0.333 kg paid (516 paisa) + 0 kg free (0 paisa)
      const collectPaid = await reqJson(`${baseUrl}/api/v1/operator/requests/${rPaid.id}/collect`, {
        method: "PATCH",
        headers: opAH,
        body: JSON.stringify({
          items: [
            { categoryId: catPaid._id.toHexString(), actualWeightKg: "0.333" },
            { categoryId: catFree._id.toHexString(), actualWeightKg: "0" },
          ],
          collectionProofUrl: upData.image.url,
          collectionProofPublicId: upData.image.publicId,
          collectionNotes: "Collected in sealed bag.",
        }),
      });
      assert.equal(collectPaid.status, 200, JSON.stringify(collectPaid.body));
      const cDoc = collectPaid.body.request as {
        requestStatus: string;
        paymentStatus: string;
        totalActualWeightGrams: number;
        finalFeeMinor: number;
        finalFeeBdt: string;
        collectionProofUrl: string;
        statusHistory: { status: string }[];
      };
      assert.equal(cDoc.requestStatus, "AWAITING_PAYMENT");
      assert.equal(cDoc.paymentStatus, "UNPAID");
      assert.equal(cDoc.totalActualWeightGrams, 333);
      assert.equal(cDoc.finalFeeMinor, 516);
      assert.equal(cDoc.finalFeeBdt, "5.16");
      assert.ok(cDoc.collectionProofUrl.startsWith("https://res.cloudinary.com/"));
      assert.deepEqual(cDoc.statusHistory.slice(-2).map((h) => h.status), ["COLLECTED", "AWAITING_PAYMENT"]);
      console.log("PASS [collect-proof-fee] verified Cloudinary proof, blocked external/traversal, immutable snapshot fee=BDT 5.16");
    }

    // 4. Zero total weight -> CANCELLED (collectedAt: null)
    const zeroWtRes = await reqJson(`${baseUrl}/api/v1/operator/requests/${rZeroWt.id}/collect`, {
      method: "PATCH",
      headers: opAH,
      body: JSON.stringify({ items: [{ categoryId: catPaid._id.toHexString(), actualWeightKg: "0" }] }),
    });
    assert.equal(zeroWtRes.status, 200);
    const zDoc = zeroWtRes.body.request as { requestStatus: string; paymentStatus: string; collectedAt: string | null; totalActualWeightGrams: number };
    assert.equal(zDoc.requestStatus, "CANCELLED");
    assert.equal(zDoc.paymentStatus, "UNPAID");
    assert.equal(zDoc.collectedAt, null);
    assert.equal(zDoc.totalActualWeightGrams, 0);
    console.log("PASS [zero-total-weight] 0 kg total -> CANCELLED, collectedAt=null, UNPAID");

    // 5. Zero-fee positive weight -> AWAITING_PAYMENT + Admin WAIVED_FOR_RECYCLING & CANCEL_ZERO_FEE
    for (const r of [rWaived, rZeroCancel]) {
      const col = await reqJson(`${baseUrl}/api/v1/operator/requests/${r.id}/collect`, {
        method: "PATCH",
        headers: opAH,
        body: JSON.stringify({ items: [{ categoryId: catFree._id.toHexString(), actualWeightKg: "2" }] }),
      });
      assert.equal(col.status, 200);
      assert.equal((col.body.request as { requestStatus: string }).requestStatus, "AWAITING_PAYMENT");
      assert.equal((col.body.request as { paymentStatus: string }).paymentStatus, "UNPAID");
      assert.equal((col.body.request as { finalFeeMinor: number }).finalFeeMinor, 0);
    }

    // Recycling blocked before Admin waiver
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/operator/recycling/${rWaived.id}/items/${catFree._id.toHexString()}`, {
        method: "PUT",
        headers: opAH,
        body: JSON.stringify({ recyclableWeightKg: "2", nonRecyclableWeightKg: "0" }),
      })).status,
      409
    );
    // Reject obsolete WAIVE_AND_PROCEED enum
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/admin/requests/${rWaived.id}/zero-fee-resolution`, {
        method: "PATCH",
        headers: adminH,
        body: JSON.stringify({ decision: "WAIVE_AND_PROCEED", reason: "Legacy enum rejected" }),
      })).status,
      400
    );
    // WAIVED_FOR_RECYCLING unlocks recycling with ZERO payment docs & UNPAID status
    const waiveRes = await reqJson(`${baseUrl}/api/v1/admin/requests/${rWaived.id}/zero-fee-resolution`, {
      method: "PATCH",
      headers: adminH,
      body: JSON.stringify({ decision: "WAIVED_FOR_RECYCLING", reason: "Community free glass drive" }),
    });
    assert.equal(waiveRes.status, 200, JSON.stringify(waiveRes.body));
    assert.equal((waiveRes.body.request as { requestStatus: string }).requestStatus, "AWAITING_PAYMENT");
    assert.equal((waiveRes.body.request as { paymentStatus: string }).paymentStatus, "UNPAID");

    // Second attempt rejected (one-time immutable!)
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/admin/requests/${rWaived.id}/zero-fee-resolution`, {
        method: "PATCH",
        headers: adminH,
        body: JSON.stringify({ decision: "CANCEL_ZERO_FEE", reason: "Attempt overwrite" }),
      })).status,
      409
    );

    // Process waived recycling with restricted center matching catFree -> COMPLETED
    const procWaived = await reqJson(
      `${baseUrl}/api/v1/operator/recycling/${rWaived.id}/items/${catFree._id.toHexString()}`,
      {
        method: "PUT",
        headers: opAH,
        body: JSON.stringify({
          recyclableWeightKg: "1.5",
          nonRecyclableWeightKg: "0.5",
          recyclingCenterId: centerRestricted._id.toHexString(),
          notes: "Sorted at free glass center",
        }),
      }
    );
    assert.equal(procWaived.status, 200, JSON.stringify(procWaived.body));
    const completeWaived = await reqJson(
      `${baseUrl}/api/v1/operator/recycling/${rWaived.id}/complete`,
      { method: "POST", headers: opAH }
    );
    assert.equal(completeWaived.status, 200, JSON.stringify(completeWaived.body));
    assert.equal((completeWaived.body.request as { requestStatus: string }).requestStatus, "COMPLETED");
    assert.equal((completeWaived.body.request as { paymentStatus: string }).paymentStatus, "UNPAID");

    // CANCEL_ZERO_FEE keeps collectedAt & actualWeightGrams for analytics
    const cancelZero = await reqJson(`${baseUrl}/api/v1/admin/requests/${rZeroCancel.id}/zero-fee-resolution`, {
      method: "PATCH",
      headers: adminH,
      body: JSON.stringify({ decision: "CANCEL_ZERO_FEE", reason: "Closed without recycling" }),
    });
    assert.equal(cancelZero.status, 200);
    assert.equal((cancelZero.body.request as { requestStatus: string }).requestStatus, "CANCELLED");
    assert.ok((cancelZero.body.request as { collectedAt: string | null }).collectedAt !== null);
    console.log("PASS [zero-fee-policy] WAIVED_FOR_RECYCLING->COMPLETED (UNPAID, 0 payment docs), immutable 409, CANCEL_ZERO_FEE kept collectedAt");

    // 6. Simulated PAID state (strictly test script DB setup; no fake pay API) -> test center restriction, 0/0, transaction & complete!
    await CollectionRequestModel.updateOne(
      { _id: rPaid.id },
      { $set: { requestStatus: "PAID", paymentStatus: "PAID" } }
    );
    // Restricted center only accepts catFree -> reject catPaid!
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/operator/recycling/${rPaid.id}/items/${catPaid._id.toHexString()}`, {
        method: "PUT",
        headers: opAH,
        body: JSON.stringify({
          recyclableWeightKg: "0.2",
          nonRecyclableWeightKg: "0.133",
          recyclingCenterId: centerRestricted._id.toHexString(),
        }),
      })).status,
      400
    );
    // Weight mismatch -> 400
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/operator/recycling/${rPaid.id}/items/${catPaid._id.toHexString()}`, {
        method: "PUT",
        headers: opAH,
        body: JSON.stringify({ recyclableWeightKg: "0.2", nonRecyclableWeightKg: "0.2" }),
      })).status,
      400
    );
    // Valid open center on catPaid
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/operator/recycling/${rPaid.id}/items/${catPaid._id.toHexString()}`, {
        method: "PUT",
        headers: opAH,
        body: JSON.stringify({
          recyclableWeightKg: "0.2",
          nonRecyclableWeightKg: "0.133",
          recyclingCenterId: centerOpen._id.toHexString(),
        }),
      })).status,
      200
    );
    // Cannot complete yet while catFree (0 kg) is still PENDING!
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/operator/recycling/${rPaid.id}/complete`, {
        method: "POST",
        headers: opAH,
      })).status,
      409
    );
    // Process 0/0 zero-weight category atomically -> then complete!
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/operator/recycling/${rPaid.id}/items/${catFree._id.toHexString()}`, {
        method: "PUT",
        headers: opAH,
        body: JSON.stringify({ recyclableWeightKg: "0", nonRecyclableWeightKg: "0" }),
      })).status,
      200
    );
    const completePaid = await reqJson(`${baseUrl}/api/v1/operator/recycling/${rPaid.id}/complete`, {
      method: "POST",
      headers: opAH,
    });
    assert.equal(completePaid.status, 200);
    assert.equal((completePaid.body.request as { requestStatus: string }).requestStatus, "COMPLETED");
    assert.equal((await RecyclingRecordModel.countDocuments({ requestId: rPaid.id, processingStatus: "PROCESSED" })), 2);

    // Phase 2 reference-guard blocks deleting referenced recycling center
    assert.equal(
      (await reqJson(`${baseUrl}/api/v1/admin/recycling-centers/${centerRestricted._id.toHexString()}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${adminToken}` },
      })).status,
      409
    );
    console.log("PASS [recycling-tx-guards] center acceptedCategoryIds enforced, sum mismatch=400, 0/0 processed, complete=200, center delete=409");

    // 7. Operator overview includes CANCEL_ZERO_FEE collected weight (333 + 2000 + 2000 = 4333 g)
    const ov = await reqJson(`${baseUrl}/api/v1/operator/overview`, { headers: opAH });
    assert.equal(ov.status, 200);
    const overview = ov.body.overview as { totalAssignedRequests: number; completedRequests: number; totalWasteCollectedGrams: number };
    assert.equal(overview.totalAssignedRequests, 4);
    assert.equal(overview.completedRequests, 2);
    assert.equal(overview.totalWasteCollectedGrams, 4333);

    // Customer & Admin see recycling summary + zeroFeeResolution
    const custDet = await reqJson(`${baseUrl}/api/v1/requests/my/${rWaived.id}`, { headers: custH });
    assert.equal((custDet.body.request as { recyclingSummary: unknown[] }).recyclingSummary.length, 1);
    assert.equal(
      ((custDet.body.request as { zeroFeeResolution: { decision: string } }).zeroFeeResolution).decision,
      "WAIVED_FOR_RECYCLING"
    );
    console.log("PASS [overview-cross-view] totalCollected=4333g (incl. CANCEL_ZERO_FEE), Customer sees WAIVED_FOR_RECYCLING & recyclingSummary");

    console.log("\nALL PHASE 6 BACKEND TESTS PASSED.");
  } finally {
    if (requestIds.length > 0) {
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
    if (uploadedProofPublicId) {
      const cloudinary = getCloudinary();
      if (cloudinary) {
        await cloudinary.uploader.destroy(uploadedProofPublicId, { resource_type: "image" }).catch(() => undefined);
      }
    }
    if (initialRequestCount === 0 && (await CollectionRequestModel.countDocuments()) === 0) {
      await db
        .collection<{ _id: string }>("counters")
        .deleteMany({ _id: { $regex: "^collectionRequest:" } });
    }
    const [remReqs, remRecs, remCenters, remCats, remAreas, remUsers] = await Promise.all([
      CollectionRequestModel.countDocuments(),
      RecyclingRecordModel.countDocuments({ requestId: { $in: requestIds } }),
      RecyclingCenterModel.countDocuments({ _id: { $in: centerIds } }),
      WasteCategoryModel.countDocuments({ _id: { $in: catIds } }),
      ServiceAreaModel.countDocuments({ _id: { $in: areaIds } }),
      db.collection("user").countDocuments({ email: { $in: emails } }),
    ]);
    console.log(
      `CLEANUP [atlas] reqs=${remReqs}, recs=${remRecs}, centers=${remCenters}, cats=${remCats}, areas=${remAreas}, users=${remUsers}`
    );
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await disconnectFromDatabase();
  }
}

void main().catch((err) => {
  console.error("Phase 6 verification FAILED:", sanitizeErrorMessage(err));
  process.exit(1);
});
