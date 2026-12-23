// Every database that holds companies' sales data. The first is the shared one; each of the
// others belongs to one enterprise company. Migrations must reach all of them, so scripts
// take the list from here. To add one: add a line here, and its binding in cloudflare.config.ts.
import pg from "pg";

export interface TenantDatabase {
	/** The database's name in Neon. null means the one in DATABASE_URL. */
	name: string | null;
	binding: string;
	/** The limited role the server signs in as. */
	role: string;
	hyperdrive: string;
	/** Stands in for the Hyperdrive ID in cloudflare.config.ts until there is a real one. */
	placeholder: string;
}

export const DATABASES: TenantDatabase[] = [
	{
		name: null,
		binding: "HYPERDRIVE",
		role: "stockroom_connector",
		hyperdrive: "learn-mcp-step-07",
		placeholder: "0".repeat(32),
	},
	{
		name: "enterprise_1",
		binding: "HYPERDRIVE_ENTERPRISE_1",
		role: "stockroom_enterprise",
		hyperdrive: "learn-mcp-step-07-enterprise-1",
		placeholder: `${"0".repeat(31)}1`,
	},
];

/** The owner's address, from the git-ignored .env file that the npm script names. */
export function ownerUrl(database?: TenantDatabase): URL {
	const text = process.env.DATABASE_URL;
	if (!text?.startsWith("postgres")) throw new Error("DATABASE_URL is missing: run this through an npm script");
	const url = new URL(text.replace("sslmode=require", "sslmode=verify-full"));
	if (database?.name) url.pathname = `/${database.name}`;
	return url;
}

/** Connects, trying again if the network drops for a moment. */
export async function connect(url: URL): Promise<pg.Client> {
	for (let attempt = 1; ; attempt++) {
		const client = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 10_000 });
		client.on("error", (error) => console.error("Database connection error:", error.message));
		try {
			await client.connect();
			return client;
		} catch (error) {
			if (attempt === 4) throw error;
			console.log("Could not reach Neon. Trying again...");
			await new Promise((done) => setTimeout(done, 3000));
		}
	}
}
