import { z } from "zod";
import { type Queryable, companyQuery, forTenant } from "./db.ts";
import { type Tenant, tenantKey } from "./tenant.ts";

export const CURRENCIES = ["PKR", "USD", "EUR", "GBP", "AED", "SAR"] as const;

export const settingsSchema = z.object({
	currency: z.enum(CURRENCIES).describe("The currency the company's amounts are in"),
	fiscalYearStart: z.number().int().min(1).max(12).describe("The month its financial year starts, 1 to 12"),
	salesThreshold: z.number().min(0).max(1_000_000_000).describe("An order worth this much or more counts as large"),
});
export type Settings = z.infer<typeof settingsSchema>;

// Used until an admin changes them. Pakistan's financial year starts in July.
export const DEFAULTS: Settings = { currency: "PKR", fiscalYearStart: 7, salesThreshold: 100_000 };

const COLUMNS = `currency, fiscal_year_start AS "fiscalYearStart", sales_threshold::float8 AS "salesThreshold"`;
const read = async (db: Queryable, orgId: string): Promise<Settings> => {
	const [row] = await companyQuery<Settings>(db, orgId, `SELECT ${COLUMNS} FROM company_settings WHERE org_id = $1`);
	return row ?? DEFAULTS;
};

const cacheKey = (tenant: Tenant) => tenantKey(tenant, "settings");

/**
 * The company's settings, from the cache when it has them. KV can be about a minute behind,
 * which is fine for these. Neon stays the source of truth, and an entry lasts a minute at most.
 */
export async function getSettings(kv: KVNamespace, tenant: Tenant): Promise<Settings> {
	const cached = settingsSchema.safeParse(await kv.get(cacheKey(tenant), "json").catch(() => null));
	if (cached.success) return cached.data;
	const settings = await forTenant(tenant, (db) => read(db, tenant.orgId));
	await kv.put(cacheKey(tenant), JSON.stringify(settings), { expirationTtl: 60 }).catch(() => {});
	return settings;
}

export async function updateSettings(kv: KVNamespace, tenant: Tenant, changes: Partial<Settings>): Promise<Settings> {
	const settings = await forTenant(tenant, async (db) => {
		const next = { ...DEFAULTS, ...changes };
		// One statement, so two admins changing different settings at once both keep their change.
		const [row] = await companyQuery<Settings>(
			db,
			tenant.orgId,
			`INSERT INTO company_settings (org_id, currency, fiscal_year_start, sales_threshold) VALUES ($1, $2, $3, $4)
			ON CONFLICT (org_id) DO UPDATE SET
				currency = coalesce($5, company_settings.currency),
				fiscal_year_start = coalesce($6, company_settings.fiscal_year_start),
				sales_threshold = coalesce($7, company_settings.sales_threshold),
				updated_at = now()
			RETURNING ${COLUMNS}`,
			[
				next.currency,
				next.fiscalYearStart,
				next.salesThreshold,
				changes.currency ?? null,
				changes.fiscalYearStart ?? null,
				changes.salesThreshold ?? null,
			],
		);
		return row;
	});
	// Only after the change is saved, or another request could cache the old values again.
	await kv.delete(cacheKey(tenant));
	return settings;
}
