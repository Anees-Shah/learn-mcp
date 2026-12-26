// The real embedding model, for scripts. It runs through the Cloudflare CLI's own sign-in, so no
// API token has to be made, stored or kept out of Git.
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { MODEL, realEmbedder } from "../src/embed.ts";

const cf = join(import.meta.dirname, "../node_modules/cf/bin/cf");
const runFile = promisify(execFile);

async function run(text: string[]): Promise<unknown> {
	for (let attempt = 1; ; attempt++) {
		try {
			const args = [cf, "ai", "run", MODEL, "--body", JSON.stringify({ text })];
			const { stdout } = await runFile(process.execPath, args, { maxBuffer: 50_000_000, timeout: 60_000 });
			return JSON.parse(stdout.slice(stdout.indexOf("{")));
		} catch (error) {
			if (attempt === 3) throw new Error(`Workers AI could not be reached: ${(error as Error).message.slice(0, 200)}`);
		}
	}
}

export const workersAi = realEmbedder(run);
