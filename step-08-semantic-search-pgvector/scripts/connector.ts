// Gives each server role a new random password, and puts it only where it is needed. No password
// is ever printed or written into the code.
//
//   npm run hyperdrive:create   the step-08 branch: creates one Hyperdrive config for each tenant
//                               database (query caching off) and writes their IDs, which are not
//                               secret, into cloudflare.config.ts. Skips any that already exist.
//   npm run connector:dev       the dev branch: writes .env.connector, which git ignores, for npm run dev.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATABASES, type TenantDatabase, connect, ownerUrl } from "./databases.ts";

const root = join(import.meta.dirname, "..");
const configFile = join(root, "cloudflare.config.ts");

function createHyperdrive(database: TenantDatabase, password: string): string {
	const url = ownerUrl(database);
	const body = JSON.stringify({
		name: database.hyperdrive,
		origin: {
			scheme: "postgresql",
			host: url.hostname,
			port: 5432,
			database: url.pathname.slice(1),
			user: database.role,
			password,
		},
		caching: { disabled: true },
	});
	try {
		const output = execFileSync(process.execPath, [join(root, "node_modules/cf/bin/cf"), "hyperdrive", "create", "--body", body], {
			cwd: root,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		});
		const id = /"id":\s*"([0-9a-f]{32})"/.exec(output)?.[1];
		if (id) return id;
	} catch (error) {
		// The failed command contains the password, so only its cleaned-up reply is shown.
		const { stdout = "", stderr = "" } = error as { stdout?: string; stderr?: string };
		console.error(`${stdout}${stderr}`.replaceAll(password, "(hidden)").slice(0, 600));
	}
	throw new Error(`Hyperdrive ${database.hyperdrive} was not created`);
}

const forHyperdrive = process.argv.includes("--hyperdrive");
const lines: string[] = [];
const client = await connect(ownerUrl());
try {
	for (const database of DATABASES) {
		const config = readFileSync(configFile, "utf8");
		if (forHyperdrive && !config.includes(database.placeholder)) {
			console.log(`${database.hyperdrive} is already set up.`); // A new password would break the live server.
			continue;
		}
		const password = randomBytes(32).toString("hex");
		// ALTER ROLE can't take parameters. The password is hex, so it can't break out of the quotes.
		await client.query(`ALTER ROLE ${database.role} PASSWORD '${password}'`);
		if (forHyperdrive) {
			const id = createHyperdrive(database, password);
			writeFileSync(configFile, config.replace(database.placeholder, id));
			console.log(`${database.hyperdrive} is ready. ID ${id} is saved in cloudflare.config.ts.`);
		} else {
			const url = ownerUrl(database);
			url.username = database.role;
			url.password = password;
			lines.push(`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_${database.binding}=${url.href}`);
		}
	}
} finally {
	await client.end();
}
if (!forHyperdrive) {
	writeFileSync(join(root, ".env.connector"), `${lines.join("\n")}\n`);
	console.log("Saved .env.connector for the dev branch.");
}
