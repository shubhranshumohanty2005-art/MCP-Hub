export type Role = "admin" | "reviewer" | "developer";

const ROLE_RANK: Record<Role, number> = {
  developer: 1,
  reviewer: 2,
  admin: 3,
};

export function hasRole(userRole: Role | undefined | null, required: Role | Role[]): boolean {
  if (!userRole) return false;
  if (Array.isArray(required)) {
    return required.some((r) => ROLE_RANK[userRole] >= ROLE_RANK[r]);
  }
  return ROLE_RANK[userRole] >= ROLE_RANK[required];
}

export function canReview(role: Role | undefined | null): boolean {
  return hasRole(role, "reviewer");
}

export function canManagePolicies(role: Role | undefined | null): boolean {
  return hasRole(role, "reviewer");
}

export function canDeletePolicies(role: Role | undefined | null): boolean {
  return hasRole(role, "admin");
}

export function canExportAudit(role: Role | undefined | null): boolean {
  return hasRole(role, "reviewer");
}

export function canVerifyAudit(role: Role | undefined | null): boolean {
  return hasRole(role, "reviewer");
}

export function canManageAgents(role: Role | undefined | null): boolean {
  return hasRole(role, "admin");
}

export function canManageUsers(role: Role | undefined | null): boolean {
  return hasRole(role, "admin");
}

export function canManageLlm(role: Role | undefined | null): boolean {
  return hasRole(role, "admin");
}

export function formatRequiredRole(required: Role | Role[]): string {
  const list = Array.isArray(required) ? required : [required];
  return list.join(" / ");
}
