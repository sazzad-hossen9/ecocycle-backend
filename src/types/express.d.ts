import type { Role } from "../lib/roles.ts";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  image: string | null;
  role: Role;
  isActive: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      jwtPayload?: Record<string, unknown>;
    }
  }
}

export {};
