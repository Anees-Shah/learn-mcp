import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler } from "agents/mcp/server";
import { type Auth, COMPANY_CLAIM, TOOLS_SCOPE, createAuth, mcpAddress } from "./auth.ts";
import { type Caller, currentRole } from "./companies.ts";
import { handlePage } from "./pages.ts";
import { createServer } from "./server.ts";

// Created once, but it builds a new server for every request, for that request's caller.
// corsOptions is off because Claude and ChatGPT call from their own servers, not from a web page.
const mcpHandler = createMcpHandler(
	({ authInfo }) => {
		const caller = authInfo?.extra?.caller as Caller | undefined;
		if (!caller) throw new Error("A request reached the tools without a verified caller");
		return createServer(caller);
	},
	{ corsOptions: false },
);

/** Checks the token, then who the person is in their company right now, then runs the tools. */
function handleMcp(request: Request, env: Env, auth: Auth): Promise<Response> {
	const checked = requireMcpAuth(
		auth,
		async (verified, claims) => {
			const userId = claims.sub;
			const orgId = claims[COMPANY_CLAIM];
			// The token says who and which company. The role comes from the database every time,
			// so removing or demoting someone works on their very next call.
			const role =
				typeof userId === "string" && typeof orgId === "string" ? await currentRole(env.DB, orgId, userId) : null;
			if (!userId || typeof orgId !== "string" || !role) {
				return Response.json(
					{
						jsonrpc: "2.0",
						id: null,
						error: { code: -32003, message: "You no longer belong to this company. Connect again to choose another." },
					},
					{ status: 403 },
				);
			}
			const caller: Caller = { userId, orgId, role };
			return mcpHandler.fetch(verified, {
				authInfo: {
					token: "", // Already checked. The tools never need it, so they don't get it.
					clientId: typeof claims.client_id === "string" ? claims.client_id : "",
					scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
					extra: { caller },
				},
			});
		},
		{
			resource: mcpAddress(env),
			requiredScopes: [TOOLS_SCOPE],
			challengeScopes: [TOOLS_SCOPE, "offline_access"],
		},
	);
	return checked(request);
}

// The sign-in addresses an app needs. Better Auth has many more, such as ones that manage
// companies, and those stay closed until a step needs them.
const PUBLIC_AUTH_PATHS = new Set([
	"/jwks",
	"/error",
	"/oauth2/authorize",
	"/oauth2/token",
	"/oauth2/register",
	"/oauth2/revoke",
	"/oauth2/userinfo",
	"/.well-known/oauth-authorization-server",
	"/.well-known/openid-configuration",
]);

export default {
	async fetch(request, env) {
		const { pathname } = new URL(request.url);
		const auth = createAuth(env);

		if (pathname === "/mcp") return handleMcp(request, env, auth);
		if (
			pathname.startsWith("/.well-known/") ||
			(pathname.startsWith("/api/auth/") && PUBLIC_AUTH_PATHS.has(pathname.slice("/api/auth".length)))
		) {
			return auth.handler(request);
		}
		return (await handlePage(request, auth, env)) ?? new Response("Not found", { status: 404 });
	},
} satisfies ExportedHandler<Env>;
