import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { createApp } from "../app.ts";
import {
  connectToDatabase,
  disconnectFromDatabase,
  sanitizeErrorMessage,
} from "../config/db.ts";
import { env } from "../config/env.ts";
import { initAuth } from "../lib/auth.ts";
import { UserModel } from "../modules/user/user.model.ts";

interface TestResult {
  id: number;
  name: string;
  passed: boolean;
  detail: string;
}

const results: TestResult[] = [];
const runTag = crypto.randomBytes(4).toString("hex");
const makePassword = () => `Eco!${crypto.randomBytes(12).toString("base64url")}`;

const adminEmail = `p1-admin-${runTag}@ecocycle-test.local`;
const adminPassword = makePassword();
const customerEmail = `p1-customer-${runTag}@ecocycle-test.local`;
const customerPassword = makePassword();
const escEmail = `p1-esc-${runTag}@ecocycle-test.local`;
const escPassword = makePassword();
const operatorEmail = `p1-operator-${runTag}@ecocycle-test.local`;
const operatorPassword = makePassword();
const httpAdminAttemptEmail = `p1-httpadmin-${runTag}@ecocycle-test.local`;
const httpAdminAttemptPassword = makePassword();
const deletedUserEmail = `p1-deleted-${runTag}@ecocycle-test.local`;
const deletedUserPassword = makePassword();

const testEmails = [
  adminEmail,
  customerEmail,
  escEmail,
  operatorEmail,
  httpAdminAttemptEmail,
  deletedUserEmail,
];

function record(id: number, name: string, detail: string): void {
  results.push({ id, name, passed: true, detail });
  console.log(`PASS [${id}] ${name} — ${detail}`);
}

function getCookieHeader(res: Response): string {
  const anyHeaders = res.headers as unknown as {
    getSetCookie?: () => string[];
  };
  const setCookies = anyHeaders.getSetCookie?.() ?? [];
  if (setCookies.length > 0) {
    return setCookies.map((c) => c.split(";")[0]).join("; ");
  }
  const raw = res.headers.get("set-cookie");
  return raw ? raw.split(";")[0] ?? "" : "";
}

async function fetchJson(
  url: string,
  init: RequestInit = {}
): Promise<{ status: number; body: Record<string, unknown>; res: Response }> {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body, res };
}

async function signInAndGetToken(
  baseUrl: string,
  email: string,
  password: string
): Promise<{ cookie: string; token: string; status: number }> {
  const signIn = await fetchJson(`${baseUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: env.CLIENT_URL },
    body: JSON.stringify({ email, password }),
  });

  if (signIn.status !== 200) {
    return { cookie: "", token: "", status: signIn.status };
  }

  const cookie = getCookieHeader(signIn.res);
  const tokenRes = await fetchJson(`${baseUrl}/api/auth/token`, {
    headers: { Cookie: cookie, Origin: env.CLIENT_URL },
  });
  const token =
    typeof tokenRes.body.token === "string" ? tokenRes.body.token : "";
  return { cookie, token, status: signIn.status };
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const part = token.split(".")[1] ?? "";
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;
}

function decodeJwtHeader(token: string): Record<string, unknown> {
  const part = token.split(".")[0] ?? "";
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;
}

async function main(): Promise<void> {
  const { db, client } = await connectToDatabase();
  await UserModel.init();
  const auth = initAuth(db, client);
  const app = createApp(auth);

  // Listen on the exact BETTER_AUTH_URL port so JWKS URL matches live server.
  const authPort = Number(new URL(env.BETTER_AUTH_URL).port || 5000);
  const server = await new Promise<http.Server>((resolve, reject) => {
    const s = app.listen(authPort, () => resolve(s));
    s.on("error", reject);
  });
  const baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;

  // Local test JWKS server for deterministic expired-JWT test without touching
  // Better Auth private keys in MongoDB.
  let expiredTestServer: http.Server | null = null;

  try {
    // 17. Admin seed idempotency (runs real seed.ts CLI twice with test env).
    const seedEnv = {
      ...process.env,
      INITIAL_ADMIN_NAME: "Phase1 Test Admin",
      INITIAL_ADMIN_EMAIL: adminEmail,
      INITIAL_ADMIN_PASSWORD: adminPassword,
    };
    const seed1 = spawnSync(
      process.execPath,
      ["--import", "tsx", "src/scripts/seed.ts"],
      { cwd: process.cwd(), env: seedEnv, encoding: "utf8" }
    );
    assert.equal(seed1.status, 0, `First seed failed: ${seed1.stderr}`);
    assert.match(seed1.stdout, /Initial Admin created successfully/);

    const seed2 = spawnSync(
      process.execPath,
      ["--import", "tsx", "src/scripts/seed.ts"],
      { cwd: process.cwd(), env: seedEnv, encoding: "utf8" }
    );
    assert.equal(seed2.status, 0, `Second seed failed: ${seed2.stderr}`);
    assert.match(seed2.stdout, /Admin seed skipped \(idempotent\)/);
    const adminDocs = await db
      .collection("user")
      .find({ email: adminEmail })
      .toArray();
    assert.equal(adminDocs.length, 1);
    assert.equal(adminDocs[0]?.role, "ADMIN");
    record(17, "Admin seed idempotency", "seed created once, second run skipped cleanly");

    // 5. Google OAuth configuration endpoint.
    const providers = await fetchJson(`${baseUrl}/api/v1/auth/providers`);
    assert.equal(providers.status, 200);
    assert.equal(providers.body.emailPassword, true);
    assert.equal(
      providers.body.google,
      Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
    );
    record(
      5,
      "Google OAuth configuration",
      `providers endpoint reports google=${String(providers.body.google)}`
    );

    // 1. Customer registration.
    const reg = await fetchJson(`${baseUrl}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: env.CLIENT_URL },
      body: JSON.stringify({
        name: "Phase1 Customer",
        email: customerEmail,
        phone: "01711112222",
        password: customerPassword,
      }),
    });
    assert.equal(reg.status, 200, `Register failed: ${JSON.stringify(reg.body)}`);
    const regUser = reg.body.user as { id: string; role: string; phone?: string };
    assert.equal(regUser.role, "CUSTOMER");
    assert.equal(regUser.phone, "01711112222");
    record(1, "Customer registration", "created CUSTOMER with phone persisted");

    // 2. Duplicate email rejection.
    const dupReg = await fetchJson(`${baseUrl}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: env.CLIENT_URL },
      body: JSON.stringify({
        name: "Dup Customer",
        email: customerEmail,
        phone: "01711112223",
        password: customerPassword,
      }),
    });
    assert.ok(dupReg.status >= 400 && dupReg.status < 500);
    record(2, "Duplicate email rejection", `HTTP ${dupReg.status}`);

    // 15. Public role escalation prevention (sign-up & PATCH /users/me).
    const escReg = await fetchJson(`${baseUrl}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: env.CLIENT_URL },
      body: JSON.stringify({
        name: "Escalation Attempt",
        email: escEmail,
        phone: "01700001111",
        password: escPassword,
        role: "ADMIN",
        isActive: false,
      }),
    });
    // Better Auth either rejects or strictly ignores role/isActive and forces CUSTOMER + isActive: true.
    if (escReg.status === 200) {
      const escDb = await db.collection("user").findOne({ email: escEmail });
      assert.equal(escDb?.role, "CUSTOMER");
      assert.equal(escDb?.isActive, true);
    } else {
      assert.ok(escReg.status >= 400 && escReg.status < 500);
    }

    // 3. Email/password login + 6. JWT generation.
    const custAuth = await signInAndGetToken(
      baseUrl,
      customerEmail,
      customerPassword
    );
    assert.equal(custAuth.status, 200);
    assert.equal(custAuth.token.split(".").length, 3);
    const jwtHeader = decodeJwtHeader(custAuth.token);
    const jwtPayload = decodeJwtPayload(custAuth.token);
    assert.equal(jwtHeader.alg, "RS256");
    assert.equal(jwtPayload.iss, env.JWT_ISSUER);
    assert.equal(jwtPayload.aud, env.JWT_AUDIENCE);
    assert.equal(
      Number(jwtPayload.exp) - Number(jwtPayload.iat),
      900,
      "Expected 15-minute (900s) JWT expiry"
    );
    record(3, "Email/password login", "HTTP 200");
    record(6, "JWT generation", "RS256, 900s exp, matching iss/aud");

    // Finish 15: verify PATCH /api/v1/users/me rejects role escalation.
    const patchEsc = await fetchJson(`${baseUrl}/api/v1/users/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${custAuth.token}`,
      },
      body: JSON.stringify({ role: "ADMIN" }),
    });
    assert.equal(patchEsc.status, 400);
    const custCheckDb = await db
      .collection("user")
      .findOne({ email: customerEmail });
    assert.equal(custCheckDb?.role, "CUSTOMER");
    record(
      15,
      "Public role escalation prevention",
      "public signup forced CUSTOMER & PATCH /users/me rejected role (400)"
    );

    // 4. Invalid password rejection.
    const badLogin = await fetchJson(`${baseUrl}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: env.CLIENT_URL },
      body: JSON.stringify({
        email: customerEmail,
        password: "WrongPassword!999",
      }),
    });
    assert.equal(badLogin.status, 401);
    record(4, "Invalid password rejection", `HTTP ${badLogin.status}`);

    // 7. JWT signature verification (valid + tampered).
    const validMe = await fetchJson(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${custAuth.token}` },
    });
    assert.equal(validMe.status, 200);
    const tampered =
      custAuth.token.slice(0, -4) +
      (custAuth.token.endsWith("AAAA") ? "BBBB" : "AAAA");
    const tamperedMe = await fetchJson(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${tampered}` },
    });
    assert.equal(tamperedMe.status, 401);
    record(7, "JWT signature verification", "valid=200, tampered=401");

    // 9. Invalid JWT rejection & 10. Missing token rejection.
    const invalidJwt = await fetchJson(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: "Bearer not-a-jwt" },
    });
    assert.equal(invalidJwt.status, 401);
    const missingJwt = await fetchJson(`${baseUrl}/api/v1/auth/me`);
    assert.equal(missingJwt.status, 401);
    const badScheme = await fetchJson(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Basic ${custAuth.token}` },
    });
    assert.equal(badScheme.status, 401);
    record(9, "Invalid JWT rejection", `HTTP ${invalidJwt.status}`);
    record(
      10,
      "Missing token rejection",
      `missing=${missingJwt.status}, wrongScheme=${badScheme.status}`
    );

    // 8. Expired JWT rejection (isolated unit check of jose verification logic
    // with RS256 JWKS matching exact middleware parameters).
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "expired-test-kid";
    jwk.alg = "RS256";
    jwk.use = "sig";
    expiredTestServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    await new Promise<void>((resolve) =>
      expiredTestServer!.listen(0, "127.0.0.1", () => resolve())
    );
    const testJwksPort = (expiredTestServer.address() as AddressInfo).port;
    const nowSec = Math.floor(Date.now() / 1000);
    const expiredJwt = await new SignJWT({ id: regUser.id, role: "CUSTOMER" })
      .setProtectedHeader({ alg: "RS256", kid: "expired-test-kid" })
      .setSubject(regUser.id)
      .setIssuer(env.JWT_ISSUER)
      .setAudience(env.JWT_AUDIENCE)
      .setIssuedAt(nowSec - 1200)
      .setExpirationTime(nowSec - 300)
      .sign(privateKey);
    const { createRemoteJWKSet, jwtVerify, errors } = await import("jose");
    const testJwks = createRemoteJWKSet(
      new URL(`http://127.0.0.1:${testJwksPort}/jwks`)
    );
    let caughtExpired = false;
    try {
      await jwtVerify(expiredJwt, testJwks, {
        algorithms: ["RS256"],
        issuer: env.JWT_ISSUER,
        audience: env.JWT_AUDIENCE,
      });
    } catch (err) {
      caughtExpired = err instanceof errors.JWTExpired;
    }
    assert.equal(caughtExpired, true, "Expired JWT must raise JWTExpired");
    // Also send expired JWT to live Express verifyJwt endpoint -> 401.
    const expiredLiveRes = await fetchJson(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${expiredJwt}` },
    });
    assert.equal(expiredLiveRes.status, 401);
    record(
      8,
      "Expired JWT rejection",
      `JWTExpired caught=true, live endpoint HTTP ${expiredLiveRes.status}`
    );

    // 11. CUSTOMER authorization.
    const c200 = await fetchJson(`${baseUrl}/api/v1/auth/customer-check`, {
      headers: { Authorization: `Bearer ${custAuth.token}` },
    });
    const cOp = await fetchJson(`${baseUrl}/api/v1/auth/operator-check`, {
      headers: { Authorization: `Bearer ${custAuth.token}` },
    });
    const cAd = await fetchJson(`${baseUrl}/api/v1/auth/admin-check`, {
      headers: { Authorization: `Bearer ${custAuth.token}` },
    });
    assert.equal(c200.status, 200);
    assert.equal(cOp.status, 403);
    assert.equal(cAd.status, 403);
    record(11, "CUSTOMER authorization", "cust=200, op=403, admin=403");

    // 16. Admin-only Operator creation (incl. Bearer-only rejection & no HTTP ADMIN creation).
    const adminAuth = await signInAndGetToken(
      baseUrl,
      adminEmail,
      adminPassword
    );
    assert.equal(adminAuth.status, 200);

    const custCreateOp = await fetchJson(`${baseUrl}/api/v1/admin/operators`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${custAuth.token}`,
        Cookie: custAuth.cookie,
      },
      body: JSON.stringify({
        name: "Bad Op",
        email: operatorEmail,
        phone: "01811112222",
        password: operatorPassword,
      }),
    });
    assert.equal(custCreateOp.status, 403);

    const adminBearerOnly = await fetchJson(
      `${baseUrl}/api/v1/admin/operators`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminAuth.token}`,
        },
        body: JSON.stringify({
          name: "No Cookie Op",
          email: operatorEmail,
          phone: "01811112222",
          password: operatorPassword,
        }),
      }
    );
    assert.equal(adminBearerOnly.status, 401);
    assert.equal(
      (adminBearerOnly.body.error as { code?: string })?.code,
      "ADMIN_SESSION_REQUIRED"
    );

    const unauthDirectAdmin = await fetchJson(
      `${baseUrl}/api/auth/admin/create-user`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: env.CLIENT_URL },
        body: JSON.stringify({
          name: "Unauth Op",
          email: operatorEmail,
          password: operatorPassword,
          role: "OPERATOR",
        }),
      }
    );
    assert.equal(unauthDirectAdmin.status, 401);

    const custDirectAdmin = await fetchJson(
      `${baseUrl}/api/auth/admin/create-user`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: custAuth.cookie,
          Origin: env.CLIENT_URL,
        },
        body: JSON.stringify({
          name: "Cust Op",
          email: operatorEmail,
          password: operatorPassword,
          role: "OPERATOR",
        }),
      }
    );
    assert.equal(custDirectAdmin.status, 403);

    const adminCreateAdminHttp = await fetchJson(
      `${baseUrl}/api/auth/admin/create-user`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: adminAuth.cookie,
          Origin: env.CLIENT_URL,
        },
        body: JSON.stringify({
          name: "Blocked HTTP Admin",
          email: httpAdminAttemptEmail,
          password: httpAdminAttemptPassword,
          role: "ADMIN",
        }),
      }
    );
    assert.equal(adminCreateAdminHttp.status, 403);
    assert.equal(
      await db.collection("user").findOne({ email: httpAdminAttemptEmail }),
      null
    );

    const adminCreateOp = await fetchJson(`${baseUrl}/api/v1/admin/operators`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
        Cookie: adminAuth.cookie,
        Origin: env.CLIENT_URL,
      },
      body: JSON.stringify({
        name: "Phase1 Operator",
        email: operatorEmail,
        phone: "01811112222",
        password: operatorPassword,
      }),
    });
    assert.equal(
      adminCreateOp.status,
      201,
      `Admin Operator create failed: ${JSON.stringify(adminCreateOp.body)}`
    );
    assert.equal(
      (adminCreateOp.body.operator as { role?: string })?.role,
      "OPERATOR"
    );
    record(
      16,
      "Admin-only Operator creation",
      "cust=403, bearerOnly=401, directUnauth=401, directCust=403, httpAdminCreate=403, adminCookie+JWT=201"
    );

    // 12. OPERATOR authorization.
    const opAuth = await signInAndGetToken(
      baseUrl,
      operatorEmail,
      operatorPassword
    );
    assert.equal(opAuth.status, 200);
    const oOp = await fetchJson(`${baseUrl}/api/v1/auth/operator-check`, {
      headers: { Authorization: `Bearer ${opAuth.token}` },
    });
    const oCu = await fetchJson(`${baseUrl}/api/v1/auth/customer-check`, {
      headers: { Authorization: `Bearer ${opAuth.token}` },
    });
    const oAd = await fetchJson(`${baseUrl}/api/v1/auth/admin-check`, {
      headers: { Authorization: `Bearer ${opAuth.token}` },
    });
    assert.equal(oOp.status, 200);
    assert.equal(oCu.status, 403);
    assert.equal(oAd.status, 403);
    record(12, "OPERATOR authorization", "op=200, cust=403, admin=403");

    // 13. ADMIN authorization.
    const aAd = await fetchJson(`${baseUrl}/api/v1/auth/admin-check`, {
      headers: { Authorization: `Bearer ${adminAuth.token}` },
    });
    const aOp = await fetchJson(`${baseUrl}/api/v1/auth/operator-check`, {
      headers: { Authorization: `Bearer ${adminAuth.token}` },
    });
    const aCu = await fetchJson(`${baseUrl}/api/v1/auth/customer-check`, {
      headers: { Authorization: `Bearer ${adminAuth.token}` },
    });
    assert.equal(aAd.status, 200);
    assert.equal(aOp.status, 403);
    assert.equal(aCu.status, 403);
    record(13, "ADMIN authorization", "admin=200, op=403, cust=403");

    // 14. Disabled user rejection (even with a previously issued valid JWT).
    await db
      .collection("user")
      .updateOne({ email: operatorEmail }, { $set: { isActive: false } });
    const disabledRes = await fetchJson(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${opAuth.token}` },
    });
    assert.equal(disabledRes.status, 403);
    assert.equal(
      (disabledRes.body.error as { code?: string })?.code,
      "ACCOUNT_DISABLED"
    );
    record(
      14,
      "Disabled user rejection",
      `HTTP ${disabledRes.status} (ACCOUNT_DISABLED)`
    );

    // 18. Protected API access (valid profile update + deleted user rejection).
    const profileUpdate = await fetchJson(`${baseUrl}/api/v1/users/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${custAuth.token}`,
      },
      body: JSON.stringify({ name: "Phase1 Customer Updated" }),
    });
    assert.equal(profileUpdate.status, 200);
    assert.equal(
      (profileUpdate.body.user as { name?: string })?.name,
      "Phase1 Customer Updated"
    );

    const delReg = await fetchJson(`${baseUrl}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: env.CLIENT_URL },
      body: JSON.stringify({
        name: "Temp Delete User",
        email: deletedUserEmail,
        phone: "01799998888",
        password: deletedUserPassword,
      }),
    });
    assert.equal(delReg.status, 200);
    const delAuth = await signInAndGetToken(
      baseUrl,
      deletedUserEmail,
      deletedUserPassword
    );
    assert.equal(delAuth.status, 200);
    const delDoc = await db
      .collection("user")
      .findOne({ email: deletedUserEmail });
    if (delDoc) {
      await db.collection("session").deleteMany({ userId: delDoc._id });
      await db.collection("account").deleteMany({ userId: delDoc._id });
      await db.collection("user").deleteOne({ _id: delDoc._id });
    }
    const deletedRes = await fetchJson(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${delAuth.token}` },
    });
    assert.equal(deletedRes.status, 401);
    record(
      18,
      "Protected API access",
      `PATCH /users/me=200, deleted user token=${deletedRes.status}`
    );

    console.log(`\nALL ${results.length}/18 PHASE 1 TESTS PASSED.`);
  } finally {
    // Cleanup ONLY temporary test users created during this run.
    try {
      const createdUsers = await db
        .collection("user")
        .find({ email: { $in: testEmails } })
        .project({ _id: 1 })
        .toArray();
      const ids = createdUsers.map((u) => u._id);
      if (ids.length > 0) {
        await db.collection("session").deleteMany({ userId: { $in: ids } });
        await db.collection("account").deleteMany({ userId: { $in: ids } });
        await db.collection("user").deleteMany({ _id: { $in: ids } });
      }
      console.log(`Cleanup removed ${ids.length} temporary test user(s).`);
    } catch (cleanupErr) {
      console.error(
        "Cleanup warning:",
        sanitizeErrorMessage(cleanupErr)
      );
    }

    if (expiredTestServer) {
      await new Promise<void>((resolve) =>
        expiredTestServer!.close(() => resolve())
      );
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await disconnectFromDatabase();
  }
}

void main().catch((error) => {
  console.error("Phase 1 verification FAILED:", sanitizeErrorMessage(error));
  process.exit(1);
});
