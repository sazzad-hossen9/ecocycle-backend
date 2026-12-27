import { fromNodeHeaders } from "better-auth/node";
import type { IncomingHttpHeaders } from "node:http";
import { getAuth } from "../../lib/auth.ts";
import { AppError } from "../../lib/http-error.ts";
import userRepository, { toPublicUser, type PublicUserDTO } from "./user.repository.ts";
import type {
  CreateOperatorInput,
  UpdateProfileInput,
} from "./user.validation.ts";

const getCurrentUserProfile = async (userId: string): Promise<PublicUserDTO> => {
  const user = await userRepository.findById(userId);
  if (!user) {
    throw new AppError(404, "NOT_FOUND", "User account not found.");
  }
  return toPublicUser(user);
};

const updateCurrentUserProfile = async (
  userId: string,
  input: UpdateProfileInput
): Promise<PublicUserDTO> => {
  const updates: { name?: string; phone?: string | null } = {};
  if (input.name !== undefined) {
    updates.name = input.name;
  }
  if (input.phone !== undefined) {
    updates.phone = input.phone;
  }

  const updated = await userRepository.updateProfileById(userId, updates);
  if (!updated) {
    throw new AppError(404, "NOT_FOUND", "User account not found.");
  }
  return toPublicUser(updated);
};

/**
 * Trusted Admin-only Operator provisioning.
 * IMPORTANT: Requires a genuine Better Auth Admin session cookie forwarded
 * via `requestHeaders` so Better Auth verifies Admin authorization itself.
 * An Express Bearer JWT is NEVER accepted as a substitute for the Admin session.
 */
const createOperatorAccount = async (
  input: CreateOperatorInput,
  requestHeaders: IncomingHttpHeaders
): Promise<PublicUserDTO> => {
  const existing = await userRepository.findByEmail(input.email);
  if (existing) {
    throw new AppError(
      409,
      "EMAIL_ALREADY_EXISTS",
      "An account with this email already exists."
    );
  }

  const auth = getAuth();

  let created: { user?: { id?: string } } | null = null;
  try {
    created = await auth.api.createUser({
      headers: fromNodeHeaders(requestHeaders),
      body: {
        email: input.email,
        password: input.password,
        name: input.name,
        role: "OPERATOR",
        data: {
          phone: input.phone,
        },
      },
    });
  } catch (error) {
    const status =
      typeof error === "object" && error !== null && "statusCode" in error
        ? Number((error as { statusCode?: unknown }).statusCode)
        : 0;
    const message =
      typeof error === "object" && error !== null && "message" in error
        ? String((error as { message?: unknown }).message)
        : "Failed to create Operator account.";

    if (status === 401) {
      throw new AppError(
        401,
        "ADMIN_SESSION_REQUIRED",
        "A valid Better Auth Admin session is required to create Operator accounts."
      );
    }
    if (status === 403) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "You do not have permission to create Operator accounts."
      );
    }
    if (status === 400 || message.toLowerCase().includes("already exists")) {
      throw new AppError(400, "OPERATOR_CREATE_FAILED", message);
    }
    throw error;
  }

  const createdId = created?.user?.id;
  if (!createdId) {
    throw new AppError(
      500,
      "OPERATOR_CREATE_FAILED",
      "Better Auth did not return the created Operator record."
    );
  }

  const persisted = await userRepository.findById(createdId);
  if (!persisted) {
    throw new AppError(
      500,
      "OPERATOR_CREATE_FAILED",
      "Created Operator could not be loaded from MongoDB."
    );
  }

  return toPublicUser(persisted);
};

const listOperators = async (): Promise<PublicUserDTO[]> => {
  const operators = await userRepository.listByRole("OPERATOR");
  return operators.map(toPublicUser);
};

export default {
  getCurrentUserProfile,
  updateCurrentUserProfile,
  createOperatorAccount,
  listOperators,
};
