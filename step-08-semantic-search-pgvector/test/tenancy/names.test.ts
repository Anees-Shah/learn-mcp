import { expect, it } from "vitest";
import { type Tenant, tenantEnvelope, tenantKey, tenantObjectName, toRole } from "../../src/tenant.ts";

const tenant: Tenant = { orgId: "acme", userId: "u1", role: "admin", tier: "shared", database: "HYPERDRIVE", requestId: "r1" };

it("starts every name with the company", () => {
	expect(tenantKey(tenant, "settings")).toBe("org:acme:settings");
	expect(tenantKey(tenant, "exports", "2026")).toBe("org:acme:exports:2026");
	expect(tenantObjectName(tenant)).toBe("org:acme:user:u1");
});

it("never gives two companies the same name", () => {
	expect(tenantKey({ orgId: "a:b" }, "c")).not.toBe(tenantKey({ orgId: "a" }, "b", "c"));
	expect(tenantKey({ orgId: "a" }, "user", "u1")).not.toBe(tenantKey({ orgId: "a:user" }, "u1"));
	expect(() => tenantKey({ orgId: "" }, "settings")).toThrow();
	expect(() => tenantObjectName({ orgId: "acme", userId: "" })).toThrow();
});

it("puts no role in the envelope, so it must be looked up again", () => {
	expect(tenantEnvelope(tenant)).toEqual({ orgId: "acme", userId: "u1", requestId: "r1" });
});

it("gives an unknown role the least access", () => {
	expect(["admin", "member", "owner", ""].map(toRole)).toEqual(["admin", "member", "member", "member"]);
});
