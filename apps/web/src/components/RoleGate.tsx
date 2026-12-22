import type { ReactNode } from "react";
import { hasRole, type Role } from "../lib/roles";
import { PermissionDenied } from "./StatePanels";

export function RoleGate({
  userRole,
  required,
  fallback,
  showDenied = false,
  children,
}: {
  userRole: Role | undefined | null;
  required: Role | Role[];
  fallback?: ReactNode;
  showDenied?: boolean;
  children: ReactNode;
}) {
  if (hasRole(userRole, required)) {
    return <>{children}</>;
  }
  if (showDenied) {
    return <PermissionDenied requiredRole={required} currentRole={userRole ?? null} />;
  }
  return <>{fallback ?? null}</>;
}
