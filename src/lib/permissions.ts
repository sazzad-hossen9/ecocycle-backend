import { createAccessControl } from "better-auth/plugins/access";
import { adminAc, defaultStatements } from "better-auth/plugins/admin/access";

/**
 * Custom Access Control for EcoCycle's three exact roles.
 * Only ADMIN receives Better Auth admin plugin permissions.
 */
export const ac = createAccessControl({
  ...defaultStatements,
});

export const CUSTOMER = ac.newRole({
  user: [],
  session: [],
});

export const OPERATOR = ac.newRole({
  user: [],
  session: [],
});

export const ADMIN = ac.newRole({
  ...adminAc.statements,
});

export const roles = {
  CUSTOMER,
  OPERATOR,
  ADMIN,
};
