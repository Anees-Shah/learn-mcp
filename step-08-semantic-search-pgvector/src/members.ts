import type { Auth } from "./auth.ts";
import type { Role, Tenant } from "./tenant.ts";
import { Refused } from "./refused.ts";

// Inviting and removing people. Better Auth's own endpoints for this need a signed-in browser,
// which a tool call doesn't have, so these write through its database adapter. That skips its
// permission checks, so adminOnly must run first, and every query names the caller's company.

const INVITATION_DAYS = 7;

export function adminOnly(tenant: Tenant, what: string): void {
	if (tenant.role !== "admin") {
		throw new Refused(
			`403 Forbidden: only a company admin can ${what}, and this user is a member. Don't try again. Suggest asking a company admin.`,
		);
	}
}

const adapterOf = async (auth: Auth) => (await auth.$context).adapter;

async function findMember(auth: Auth, tenant: Tenant, email: string) {
	const adapter = await adapterOf(auth);
	const user = await adapter.findOne<{ id: string; name: string }>({ model: "user", where: [{ field: "email", value: email }] });
	if (!user) return null;
	const member = await adapter.findOne<{ id: string; userId: string }>({
		model: "member",
		where: [
			{ field: "organizationId", value: tenant.orgId },
			{ field: "userId", value: user.id },
		],
	});
	return member && { ...member, name: user.name };
}

export async function inviteMember(auth: Auth, tenant: Tenant, input: { email: string; role: Role }) {
	adminOnly(tenant, "invite people");
	const email = input.email.toLowerCase();
	if (await findMember(auth, tenant, email)) throw new Refused(`${email} is already in this company. Nothing was changed.`);
	const adapter = await adapterOf(auth);
	const mine = [
		{ field: "organizationId", value: tenant.orgId },
		{ field: "email", value: email },
		{ field: "status", value: "pending" },
	];
	// A new invitation replaces an old one, so the role in the latest one is the one that counts.
	await adapter.updateMany({ model: "invitation", where: mine, update: { status: "canceled" } });
	const expiresAt = new Date(Date.now() + INVITATION_DAYS * 86_400_000);
	await adapter.create({
		model: "invitation",
		data: {
			organizationId: tenant.orgId,
			email,
			role: input.role,
			status: "pending",
			inviterId: tenant.userId,
			createdAt: new Date(),
			expiresAt,
		},
	});
	// Says nothing about whether this email has an account: that isn't this company's business.
	return { email, role: input.role, expiresOn: expiresAt.toISOString().slice(0, 10) };
}

export async function removeMember(auth: Auth, tenant: Tenant, input: { email: string }) {
	adminOnly(tenant, "remove people");
	const email = input.email.toLowerCase();
	const member = await findMember(auth, tenant, email);
	if (!member) throw new Refused(`Nobody with the email ${email} is in this company. Call list_company_members to see who is.`);
	// The person asking is an admin, so refusing this also means a company keeps at least one.
	if (member.userId === tenant.userId) throw new Refused("You can't remove yourself. Ask another admin to do it.");
	await (await adapterOf(auth)).delete({
		model: "member",
		where: [
			{ field: "id", value: member.id },
			{ field: "organizationId", value: tenant.orgId },
		],
	});
	return { email, name: member.name };
}
