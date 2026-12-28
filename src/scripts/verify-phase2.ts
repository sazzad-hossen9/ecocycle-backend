import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { Types } from "mongoose";
import { createApp } from "../app.ts";
import {
  connectToDatabase,
  disconnectFromDatabase,
  sanitizeErrorMessage,
} from "../config/db.ts";
import { env, isCloudinaryConfigured } from "../config/env.ts";
import { initAuth } from "../lib/auth.ts";
import { bdtInputToMinor } from "../lib/money.ts";
import { ServiceAreaModel } from "../modules/area/area.model.ts";
import { WasteCategoryModel } from "../modules/category/category.model.ts";
import { RecyclingCenterModel } from "../modules/recycling-center/recycling-center.model.ts";
import uploadService from "../modules/upload/upload.service.ts";
import { UserModel } from "../modules/user/user.model.ts";

const tag = crypto.randomBytes(4).toString("hex");
const makePass = () => `Eco!${crypto.randomBytes(12).toString("base64url")}`;

// Minimal valid 1x1 transparent PNG bytes.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
  "base64"
);

function getCookieHeader(res: Response): string {
  const anyH = res.headers as unknown as { getSetCookie?: () => string[] };
  const list = anyH.getSetCookie?.() ?? [];
  if (list.length > 0) return list.map((c) => c.split(";")[0]).join("; ");
  const raw = res.headers.get("set-cookie");
  return raw ? raw.split(";")[0] ?? "" : "";
}

async function fetchJson(url: string, init: RequestInit = {}) {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body, res };
}

async function login(baseUrl: string, email: string, password: string) {
  const res = await fetchJson(`${baseUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: env.CLIENT_URL },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  const cookie = getCookieHeader(res.res);
  const tok = await fetchJson(`${baseUrl}/api/auth/token`, {
    headers: { Cookie: cookie, Origin: env.CLIENT_URL },
  });
  assert.equal(typeof tok.body.token, "string");
  return { cookie, token: tok.body.token as string };
}

async function main() {
  const { db, client } = await connectToDatabase();
  await Promise.all([
    UserModel.init(),
    WasteCategoryModel.init(),
    ServiceAreaModel.init(),
    RecyclingCenterModel.init(),
  ]);
  const auth = initAuth(db, client);
  const app = createApp(auth);

  const authPort = Number(new URL(env.BETTER_AUTH_URL).port || 5000);
  const server = http.createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(authPort, () => resolve());
  });
  const baseUrl = `http://localhost:${authPort}`;

  const adminEmail = `p2-admin-${tag}@ecocycle-test.local`;
  const adminPass = makePass();
  const custEmail = `p2-cust-${tag}@ecocycle-test.local`;
  const custPass = makePass();
  const opEmail = `p2-op-${tag}@ecocycle-test.local`;
  const opPass = makePass();

  const createdCatIds: string[] = [];
  const createdAreaIds: string[] = [];
  const createdCenterIds: string[] = [];
  const uploadedPublicIds: string[] = [];
  const tempRefIds: { col: string; id: Types.ObjectId }[] = [];

  try {
    // Currency helper sanity checks
    assert.equal(bdtInputToMinor("0"), 0);
    assert.equal(bdtInputToMinor("15.5"), 1550);
    assert.equal(bdtInputToMinor("19.99"), 1999);
    assert.equal(bdtInputToMinor("-5"), null);
    assert.equal(bdtInputToMinor("10.123"), null);
    console.log("PASS [money] exact integer-paisa parser verified");

    // Temp test users
    await auth.api.createUser({
      body: { name: "P2 Admin", email: adminEmail, password: adminPass, role: "ADMIN" },
    });
    const custReg = await fetchJson(`${baseUrl}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: env.CLIENT_URL },
      body: JSON.stringify({
        name: "P2 Customer",
        email: custEmail,
        phone: "01711000111",
        password: custPass,
      }),
    });
    assert.equal(custReg.status, 200);

    const adminAuth = await login(baseUrl, adminEmail, adminPass);
    const custAuth = await login(baseUrl, custEmail, custPass);

    // 1. RBAC guards
    assert.equal(
      (await fetchJson(`${baseUrl}/api/v1/admin/categories`)).status,
      401
    );
    assert.equal(
      (
        await fetchJson(`${baseUrl}/api/v1/admin/categories`, {
          headers: { Authorization: `Bearer ${custAuth.token}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetchJson(`${baseUrl}/api/v1/admin/areas`, {
          headers: { Authorization: `Bearer ${custAuth.token}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetchJson(`${baseUrl}/api/v1/admin/recycling-centers`, {
          headers: { Authorization: `Bearer ${custAuth.token}` },
        })
      ).status,
      403
    );
    console.log("PASS [rbac] unauth=401 and customer=403 on all Admin Master Data routes");

    // 2. Cloudinary Upload Tests (live upload if configured)
    assert.equal(
      (await fetchJson(`${baseUrl}/api/v1/uploads/image`, { method: "POST" })).status,
      401
    );

    const fakePngForm = new FormData();
    fakePngForm.append(
      "image",
      new Blob([Buffer.from("not-a-real-png-binary-data")], { type: "image/png" }),
      "fake.png"
    );
    fakePngForm.append("folder", "categories");
    const fakeRes = await fetchJson(`${baseUrl}/api/v1/uploads/image`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminAuth.token}` },
      body: fakePngForm,
    });
    assert.equal(fakeRes.status, 400);

    const svgForm = new FormData();
    svgForm.append(
      "image",
      new Blob([Buffer.from("<svg></svg>")], { type: "image/svg+xml" }),
      "bad.svg"
    );
    const svgRes = await fetchJson(`${baseUrl}/api/v1/uploads/image`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminAuth.token}` },
      body: svgForm,
    });
    assert.equal(svgRes.status, 400);

    const custCatUpload = new FormData();
    custCatUpload.append("image", new Blob([TINY_PNG], { type: "image/png" }), "t.png");
    custCatUpload.append("folder", "categories");
    const custUploadRes = await fetchJson(`${baseUrl}/api/v1/uploads/image`, {
      method: "POST",
      headers: { Authorization: `Bearer ${custAuth.token}` },
      body: custCatUpload,
    });
    assert.equal(custUploadRes.status, 403);

    let testCategoryImageUrl = "https://res.cloudinary.com/demo/image/upload/sample.jpg";
    let testCategoryPublicId: string | null = null;
    if (isCloudinaryConfigured) {
      const realForm = new FormData();
      realForm.append("image", new Blob([TINY_PNG], { type: "image/png" }), "p2-test.png");
      realForm.append("folder", "categories");
      const realRes = await fetchJson(`${baseUrl}/api/v1/uploads/image`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminAuth.token}` },
        body: realForm,
      });
      assert.equal(realRes.status, 201, `Cloudinary upload failed: ${JSON.stringify(realRes.body)}`);
      const uploaded = realRes.body.image as { url: string; publicId: string };
      assert.ok(uploaded.url.startsWith("https://res.cloudinary.com/"));
      testCategoryImageUrl = uploaded.url;
      testCategoryPublicId = uploaded.publicId;
      uploadedPublicIds.push(uploaded.publicId);
      console.log("PASS [upload] live Cloudinary upload succeeded + magic bytes + SVG + RBAC blocked");
    } else {
      console.log("SKIP [upload-live] Cloudinary env not configured");
    }

    // 3. Waste Categories CRUD + deactivate-vs-delete
    const catCreate = await fetchJson(`${baseUrl}/api/v1/admin/categories`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({
        name: `P2 Plastic ${tag}`,
        description: "Clean recyclable household plastic bottles and containers.",
        acceptedExamples: ["PET bottles", "HDPE jugs"],
        imageUrl: testCategoryImageUrl,
        imagePublicId: testCategoryPublicId,
        pricePerKgMinor: 1500,
        isActive: true,
      }),
    });
    assert.equal(catCreate.status, 201);
    const catId = (catCreate.body.category as { id: string }).id;
    createdCatIds.push(catId);

    const catDup = await fetchJson(`${baseUrl}/api/v1/admin/categories`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({
        name: `p2 plastic ${tag}`,
        description: "Duplicate case-insensitive category test.",
        acceptedExamples: ["Bottles"],
        imageUrl: testCategoryImageUrl,
        pricePerKgMinor: 1000,
        isActive: true,
      }),
    });
    assert.equal(catDup.status, 409);

    // Public list includes active category
    const pubCats1 = await fetchJson(`${baseUrl}/api/v1/categories/public`);
    assert.equal(pubCats1.status, 200);
    assert.ok((pubCats1.body.data as { id: string }[]).some((c) => c.id === catId));

    // Deactivate hides from public list
    const catDeact = await fetchJson(`${baseUrl}/api/v1/admin/categories/${catId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({ isActive: false }),
    });
    assert.equal(catDeact.status, 200);
    const pubCats2 = await fetchJson(`${baseUrl}/api/v1/categories/public`);
    assert.ok(!(pubCats2.body.data as { id: string }[]).some((c) => c.id === catId));

    // Referenced category cannot be deleted (409 RESOURCE_IN_USE)
    const fakeReqId = new Types.ObjectId();
    await db.collection("collectionRequests").insertOne({
      _id: fakeReqId,
      items: [{ categoryId: new Types.ObjectId(catId) }],
    });
    tempRefIds.push({ col: "collectionRequests", id: fakeReqId });
    const catDelBlocked = await fetchJson(`${baseUrl}/api/v1/admin/categories/${catId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${adminAuth.token}` },
    });
    assert.equal(catDelBlocked.status, 409);
    assert.equal(
      (catDelBlocked.body.error as { code?: string })?.code,
      "RESOURCE_IN_USE"
    );
    await db.collection("collectionRequests").deleteOne({ _id: fakeReqId });
    console.log("PASS [categories] CRUD, dup=409, inactive hidden from public, in-use delete=409");

    // 4. Service Areas CRUD + duplicate + in-use protection
    const areaCreate = await fetchJson(`${baseUrl}/api/v1/admin/areas`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({
        name: `P2 Dhanmondi ${tag}`,
        city: "Dhaka",
        description: "Residential zone pickup coverage.",
        isActive: true,
      }),
    });
    assert.equal(areaCreate.status, 201);
    const areaId = (areaCreate.body.area as { id: string }).id;
    createdAreaIds.push(areaId);

    const areaDup = await fetchJson(`${baseUrl}/api/v1/admin/areas`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({
        name: `p2 dhanmondi ${tag}`,
        city: "dhaka",
        description: "Duplicate area.",
        isActive: true,
      }),
    });
    assert.equal(areaDup.status, 409);

    const pubAreas = await fetchJson(`${baseUrl}/api/v1/areas/public`);
    assert.ok((pubAreas.body.data as { id: string }[]).some((a) => a.id === areaId));

    const fakeAreaReqId = new Types.ObjectId();
    await db.collection("collectionRequests").insertOne({
      _id: fakeAreaReqId,
      areaId: new Types.ObjectId(areaId),
    });
    tempRefIds.push({ col: "collectionRequests", id: fakeAreaReqId });
    assert.equal(
      (
        await fetchJson(`${baseUrl}/api/v1/admin/areas/${areaId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${adminAuth.token}` },
        })
      ).status,
      409
    );
    await db.collection("collectionRequests").deleteOne({ _id: fakeAreaReqId });
    assert.equal(
      (
        await fetchJson(`${baseUrl}/api/v1/admin/areas/${areaId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${adminAuth.token}` },
        })
      ).status,
      200
    );
    createdAreaIds.length = 0;
    console.log("PASS [areas] CRUD, public active, dup=409, in-use=409, unused delete=200");

    // 5. Recycling Centers CRUD + category ref check + in-use protection
    const badCenter = await fetchJson(`${baseUrl}/api/v1/admin/recycling-centers`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({
        name: `P2 Bad Center ${tag}`,
        city: "Dhaka",
        address: "12 Industrial Road",
        acceptedCategoryIds: [new Types.ObjectId().toHexString()],
        isActive: true,
      }),
    });
    assert.equal(badCenter.status, 400);

    const centerCreate = await fetchJson(`${baseUrl}/api/v1/admin/recycling-centers`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({
        name: `P2 GreenLoop ${tag}`,
        city: "Dhaka",
        address: "12 Industrial Road, Tejgaon",
        acceptedCategoryIds: [catId],
        contactPhone: "01712345678",
        isActive: true,
      }),
    });
    assert.equal(centerCreate.status, 201);
    const centerId = (centerCreate.body.center as { id: string }).id;
    createdCenterIds.push(centerId);

    const fakeRecId = new Types.ObjectId();
    await db.collection("recyclingRecords").insertOne({
      _id: fakeRecId,
      recyclingCenterId: new Types.ObjectId(centerId),
    });
    tempRefIds.push({ col: "recyclingRecords", id: fakeRecId });
    assert.equal(
      (
        await fetchJson(`${baseUrl}/api/v1/admin/recycling-centers/${centerId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${adminAuth.token}` },
        })
      ).status,
      409
    );
    await db.collection("recyclingRecords").deleteOne({ _id: fakeRecId });
    assert.equal(
      (
        await fetchJson(`${baseUrl}/api/v1/admin/recycling-centers/${centerId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${adminAuth.token}` },
        })
      ).status,
      200
    );
    createdCenterIds.length = 0;
    console.log("PASS [recycling-centers] CRUD, badCat=400, in-use=409, unused delete=200");

    // Delete test category (now unreferenced)
    assert.equal(
      (
        await fetchJson(`${baseUrl}/api/v1/admin/categories/${catId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${adminAuth.token}` },
        })
      ).status,
      200
    );
    createdCatIds.length = 0;
    uploadedPublicIds.length = 0; // deleteCategory triggered best-effort Cloudinary cleanup

    // 6. Operators full CRUD + stats + role tampering block + in-use protection
    const opCreate = await fetchJson(`${baseUrl}/api/v1/admin/operators`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
        Cookie: adminAuth.cookie,
        Origin: env.CLIENT_URL,
      },
      body: JSON.stringify({
        name: `P2 Operator ${tag}`,
        email: opEmail,
        phone: "01811223344",
        password: opPass,
      }),
    });
    assert.equal(opCreate.status, 201);
    const opId = (opCreate.body.operator as { id: string }).id;

    const opList = await fetchJson(
      `${baseUrl}/api/v1/admin/operators?search=${encodeURIComponent(tag)}&page=1&pageSize=10`,
      { headers: { Authorization: `Bearer ${adminAuth.token}` } }
    );
    assert.equal(opList.status, 200);
    assert.equal((opList.body.data as unknown[]).length, 1);

    const opStats = await fetchJson(`${baseUrl}/api/v1/admin/operators/${opId}/stats`, {
      headers: { Authorization: `Bearer ${adminAuth.token}` },
    });
    assert.equal(opStats.status, 200);
    assert.equal((opStats.body.stats as { assignedRequests: number }).assignedRequests, 0);

    // Reject role change on PATCH
    const badOpPatch = await fetchJson(`${baseUrl}/api/v1/admin/operators/${opId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({ role: "ADMIN" }),
    });
    assert.equal(badOpPatch.status, 400);

    // Referenced Operator cannot be deleted
    const fakeOpReqId = new Types.ObjectId();
    await db.collection("collectionRequests").insertOne({
      _id: fakeOpReqId,
      operatorId: new Types.ObjectId(opId),
    });
    tempRefIds.push({ col: "collectionRequests", id: fakeOpReqId });
    assert.equal(
      (
        await fetchJson(`${baseUrl}/api/v1/admin/operators/${opId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${adminAuth.token}` },
        })
      ).status,
      409
    );
    await db.collection("collectionRequests").deleteOne({ _id: fakeOpReqId });

    // Unused Operator deleted cleanly along with auth records
    assert.equal(
      (
        await fetchJson(`${baseUrl}/api/v1/admin/operators/${opId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${adminAuth.token}` },
        })
      ).status,
      200
    );
    assert.equal(await db.collection("user").findOne({ email: opEmail }), null);
    console.log("PASS [operators] CRUD, paginated search, stats, role patch=400, in-use=409, delete=200");

    console.log("\nALL PHASE 2 INTEGRATION TESTS PASSED.");
  } finally {
    for (const ref of tempRefIds) {
      await db.collection(ref.col).deleteOne({ _id: ref.id }).catch(() => undefined);
    }
    for (const id of createdCenterIds) {
      await RecyclingCenterModel.findByIdAndDelete(id).catch(() => undefined);
    }
    for (const id of createdAreaIds) {
      await ServiceAreaModel.findByIdAndDelete(id).catch(() => undefined);
    }
    for (const id of createdCatIds) {
      await WasteCategoryModel.findByIdAndDelete(id).catch(() => undefined);
    }
    for (const pid of uploadedPublicIds) {
      await uploadService.deleteCloudinaryImage(pid);
    }
    // Clean up only temporary test users created by this script.
    const testUsers = await db
      .collection("user")
      .find({ email: { $in: [adminEmail, custEmail, opEmail] } })
      .project({ _id: 1 })
      .toArray();
    for (const u of testUsers) {
      await db.collection("session").deleteMany({ userId: u._id });
      await db.collection("account").deleteMany({ userId: u._id });
      await db.collection("user").deleteOne({ _id: u._id });
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await disconnectFromDatabase();
  }
}

void main().catch((err) => {
  console.error("Phase 2 verification FAILED:", sanitizeErrorMessage(err));
  process.exit(1);
});
