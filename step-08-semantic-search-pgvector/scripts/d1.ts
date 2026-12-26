// Runs one SQL statement on this step's online sign-in database, through the Cloudflare CLI.
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const D1_ID = "d40ce9c1-8fcb-4eaa-a09e-1dd10918a4e6";

export function d1<Row>(sql: string): Row[] {
	const cf = join(import.meta.dirname, "../node_modules/cf/bin/cf");
	const output = execFileSync(process.execPath, [cf, "d1", "query", D1_ID, "--sql", sql], { encoding: "utf8" });
	const [{ results }] = JSON.parse(output.slice(output.indexOf("["))) as [{ results: Row[] }];
	return results;
}

/** An email from the command line, safe to put between quotes in SQL. */
export function emailArgument(): string {
	const email = (process.argv.at(-1) ?? "").toLowerCase();
	if (!/^[a-z0-9._+-]+@[a-z0-9.-]+$/.test(email)) throw new Error("Give an email address, such as sara@example.com");
	return email;
}
