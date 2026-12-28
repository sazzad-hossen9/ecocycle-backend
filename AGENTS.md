# EcoCycle Backend — Engineering Guidelines

## Production Setup
- Deployed as a Vercel Node.js serverless function (`api/index.js` → `dist/serverless.js`, `"framework": null`, `installCommand: "npm ci --include=dev"`, `outputDirectory: "public"` with disallow-all `public/robots.txt`).
- Reuses pooled Mongoose connection, native `Db`/`MongoClient`, Better Auth instance, and Express 5 app across warm invocations.
- **Database readiness guard:** `src/serverless.ts` checks `getDatabaseStatus() !== "connected"` on every invocation and reconnects cleanly via `connectToDatabase()` if a thawed container dropped its idle Atlas socket.
- Production database is **`ecocycle_prod`** (strictly separate from `ecocycle_dev`).

## Non-Negotiable Domain & Security Rules
- Exactly three roles: `ADMIN`, `OPERATOR`, `CUSTOMER`. Public email and Google OAuth registrations always persist `CUSTOMER` + `isActive: true`.
- RS256 JWTs (`15m` TTL) verified via `jose` against Better Auth JWKS (`GET /api/auth/jwks`); every protected route checks live MongoDB `role` and `isActive`.
- Integer grams for all weight math and integer paisa (`BigInt` intermediate arithmetic) for all money math.
- Request statuses (9) and payment statuses (4) stay strictly independent.
- **SSLCommerz:** Configured in `SANDBOX` mode (`SSLCOMMERZ_MODE=sandbox`). Actual revenue includes ONLY verified `PAID` + `LIVE` payments. Zero-fee waived requests create `0` payment documents and never become `PAID`.
- **Gemini AI:** Public catalog privacy boundary only — never pass user accounts, pickup requests, or payment records to prompts.
- **Cloudinary:** Server-side type/size/magic-byte checks and role-scoped upload folders (`categories` Admin-only, `proofs` Operator/Admin-only).

## Code Quality & Commits
- Follow modular architecture: `routes → controller → service → repository → model` + Zod `validation`.
- Run `npm run typecheck && npm run build` before committing.
- Never commit `.env`, `.env.local`, credentials, or hardcoded demo passwords.
- Use focused conventional commits on `main` (no force-pushes).
