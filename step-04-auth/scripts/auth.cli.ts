// Used only by `npm run auth:generate`, which writes the SQL for Better Auth's tables.
// The tool can't read a D1 database, so it gets the same settings on an empty local one.
import { DatabaseSync } from "node:sqlite";
import { createAuth } from "../src/auth.ts";

export const auth = createAuth(
	{
		DB: undefined as unknown as D1Database,
		BETTER_AUTH_URL: "http://localhost:5173",
		BETTER_AUTH_SECRET: "x".repeat(32), // Not a real secret: nothing is signed here.
	},
	new DatabaseSync(":memory:"),
);
