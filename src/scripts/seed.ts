import { z } from "zod";
import {
  connectToDatabase,
  disconnectFromDatabase,
  sanitizeErrorMessage,
} from "../config/db.ts";
import { initAuth } from "../lib/auth.ts";
import { UserModel } from "../modules/user/user.model.ts";
import userRepository from "../modules/user/user.repository.ts";

const seedEnvSchema = z.object({
  INITIAL_ADMIN_NAME: z
    .string()
    .trim()
    .min(2, "INITIAL_ADMIN_NAME must be at least 2 characters"),
  INITIAL_ADMIN_EMAIL: z
    .string()
    .trim()
    .toLowerCase()
    .email("INITIAL_ADMIN_EMAIL must be a valid email address"),
  INITIAL_ADMIN_PASSWORD: z
    .string()
    .min(8, "INITIAL_ADMIN_PASSWORD must be at least 8 characters")
    .max(128, "INITIAL_ADMIN_PASSWORD must be 128 characters or fewer"),
});

/**
 * Idempotent CLI-only initial Admin seed script.
 * Reads credentials solely from environment variables, never logs passwords,
 * and safely skips creation if the Admin account already exists.
 */
async function seedInitialAdmin(): Promise<void> {
  const parsed = seedEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `  - ${issue.path.join(".")}: ${issue.message}`
    );
    console.error(
      `Missing or invalid initial Admin seed configuration:\n${issues.join("\n")}`
    );
    process.exit(1);
  }

  const { INITIAL_ADMIN_NAME, INITIAL_ADMIN_EMAIL, INITIAL_ADMIN_PASSWORD } =
    parsed.data;

  try {
    const { db, client } = await connectToDatabase();
    await UserModel.init();
    const auth = initAuth(db, client);

    const existing = await userRepository.findByEmail(INITIAL_ADMIN_EMAIL);
    if (existing) {
      if (existing.role !== "ADMIN") {
        console.error(
          `Seed aborted: account "${INITIAL_ADMIN_EMAIL}" already exists with role "${existing.role}". Refusing to auto-escalate.`
        );
        process.exitCode = 1;
        return;
      }
      console.log(
        `Admin seed skipped (idempotent): "${INITIAL_ADMIN_EMAIL}" already exists with role ADMIN.`
      );
      return;
    }

    // Trusted non-HTTP server call (no headers/request) — allowed by Better Auth
    // admin plugin createUser AND databaseHooks.user.create.before.
    const result = await auth.api.createUser({
      body: {
        name: INITIAL_ADMIN_NAME,
        email: INITIAL_ADMIN_EMAIL,
        password: INITIAL_ADMIN_PASSWORD,
        role: "ADMIN",
      },
    });

    const createdId = result?.user?.id;
    if (!createdId) {
      throw new Error("Better Auth did not return a created Admin user ID.");
    }

    const persisted = await userRepository.findById(createdId);
    if (!persisted || persisted.role !== "ADMIN") {
      throw new Error(
        `Created user role verification failed (expected ADMIN, got ${persisted?.role ?? "missing"}).`
      );
    }

    console.log(
      `Initial Admin created successfully: "${persisted.email}" (role: ${persisted.role}).`
    );
  } catch (error) {
    console.error(`Admin seed failed: ${sanitizeErrorMessage(error)}`);
    process.exitCode = 1;
  } finally {
    await disconnectFromDatabase();
  }
}

void seedInitialAdmin();
