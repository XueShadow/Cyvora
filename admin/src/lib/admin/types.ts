export const adminRoles = ["super_admin", "admin", "moderator", "support_admin"] as const;
export type AdminRole = (typeof adminRoles)[number];

export const permissions = [
  "dashboard.view",
  "users.view",
  "users.manage",
  "users.delete.request",
  "users.delete.review",
  "families.view",
  "families.invites.revoke",
  "scans.view",
  "intelligence.view",
  "intelligence.review",
  "intelligence.manage",
  "providers.view",
  "analytics.view",
  "audit.view",
  "admins.manage",
  "settings.manage",
] as const;
export type AdminPermission = (typeof permissions)[number];

export const rolePermissions: Record<AdminRole, readonly AdminPermission[]> = {
  super_admin: permissions,
  admin: [
    "dashboard.view", "users.view", "users.manage", "users.delete.request",
    "families.view", "families.invites.revoke", "scans.view",
    "intelligence.view", "intelligence.review", "intelligence.manage",
    "providers.view", "analytics.view", "audit.view",
  ],
  moderator: ["intelligence.view", "intelligence.review"],
  support_admin: ["dashboard.view", "users.view"],
};

export type AdminIdentity = {
  id: string;
  email: string;
  role: AdminRole;
};

export type AdminSession = {
  kind: "authenticated";
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  identity: AdminIdentity;
  mfaVerifiedAt: number;
};

export type PendingSession = {
  kind: "mfa" | "enrollment" | "reauth";
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  identity: AdminIdentity;
  factorId: string;
  challengeId: string;
  factorType: "totp" | "phone";
  expiresAtPending: number;
  totpSecret?: string;
  totpUri?: string;
  activeUserId?: string;
};

export type PageResult<T> = {
  data: T[];
  total: number;
  page: number;
  perPage: number;
};

export function canRole(role: AdminRole, permission: AdminPermission): boolean {
  return rolePermissions[role].includes(permission);
}
