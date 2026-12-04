import { describe, expect, it } from "vitest";
import { canRole, rolePermissions } from "@/lib/admin/types";

describe("administrator permissions", () => {
  it("keeps high-impact access exclusive to super administrators", () => {
    expect(canRole("super_admin", "users.delete.review")).toBe(true);
    expect(canRole("admin", "users.delete.review")).toBe(false);
    expect(canRole("moderator", "admins.manage")).toBe(false);
    expect(canRole("support_admin", "intelligence.manage")).toBe(false);
  });

  it("limits moderator and support roles to their designated surfaces", () => {
    expect(rolePermissions.moderator).toEqual(["intelligence.view", "intelligence.review"]);
    expect(rolePermissions.support_admin).toEqual(["dashboard.view", "users.view"]);
  });
});
