// Gives the stockroom_connector role a new random password, and puts that password only where
// it is needed. It is never printed, and never goes into the code.
//
//   npm run hyperdrive:create   the step-06 branch: creates the Hyperdrive config (query caching
//                               off) and writes its ID, which is not a secret, into
//                               cloudflare.config.ts. Run this one yourself, in your own terminal.
//   npm run connector:dev       the dev branch: writes .env.connector, which git ignores, for npm run dev.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const NO_ID = "0".repeat(32);
const root = join(import.meta.dirname, "..");
const configFile = join(root, "cloudflare.config.ts");
const forHyperdrive = process.argv.includes("--hyperdrive");

const owner = process.env.DATABASE_URL;
if (!owner?.startsWith("postgres")) throw new Error("DATABASE_URL is missing: run this through an npm script");
const config = readFileSync(configFile, "utf8");
if (forHyperdrive && !config.includes(NO_ID)) {
	throw new Error("cloudflare.config.ts already has a Hyperdrive ID. A new password here would break the live server.");
}

const password = randomBytes(32).toString("hex");

/** Connects to Neon, trying again if the network drops for a moment. */
async function connect(url: string): Promise<pg.Client> {
	for (let attempt = 1; ; attempt++) {
		const client = new pg.Client({
			connectionString: url.replace("sslmode=require", "sslmode=verify-full"),
			connectionTimeoutMillis: 10_000,
		});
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

const client = await connect(owner);
try {
	// ALTER ROLE can't take parameters. The password is hex, so it can't break out of the quotes.
	await client.query(`ALTER ROLE stockroom_connector PASSWORD '${password}'`);
} finally {
	await client.end();
}

const url = new URL(owner);
if (forHyperdrive) {
	const body = JSON.stringify({
		name: "learn-mcp-step-06",
		origin: {
			scheme: "postgresql",
			host: url.hostname,
			port: 5432,
			database: url.pathname.slice(1),
			user: "stockroom_connector",
			password,
		},
		caching: { disabled: true },
	});
	let output: string;
	try {
		output = execFileSync(process.execPath, [join(root, "node_modules/cf/bin/cf"), "hyperdrive", "create", "--body", body], {
			cwd: root,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		});
	} catch (error) {
		// The failed command contains the password, so only its cleaned-up reply is shown.
		const { stdout = "", stderr = "" } = error as { stdout?: string; stderr?: string };
		console.error(`Hyperdrive was not created: ${`${stdout}${stderr}`.replaceAll(password, "(hidden)").slice(0, 600)}`);
		process.exit(1);
	}
	const id = /"id":\s*"([0-9a-f]{32})"/.exec(output)?.[1];
	if (!id) throw new Error("Hyperdrive replied without an ID. Check npx cf hyperdrive list.");
	writeFileSync(configFile, config.replace(NO_ID, id));
	console.log(`Hyperdrive is ready. ID ${id} is saved in cloudflare.config.ts.`);
} else {
	url.username = "stockroom_connector";
	url.password = password;
	writeFileSync(
		join(root, ".env.connector"),
		`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE=${url.href}\n`,
	);
	console.log("Saved .env.connector for the dev branch.");
}
