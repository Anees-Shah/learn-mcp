import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler } from "agents/mcp/server";
import { type Auth, COMPANY_CLAIM, TOOLS_SCOPE, createAuth, mcpAddress } from "./auth.ts";
import { handlePage } from "./pages.ts";
import { createServer } from "./server.ts";
import { type Tenant, resolveTenant } from "./tenant.ts";

// Created once, but it builds a new server for every request, for that request's caller.
// corsOptions is off because Claude and ChatGPT call from their own servers, not from a web page.
const mcpHandler = createMcpHandler(
	({ authInfo }) => {
		const { tenant, auth } = (authInfo?.extra ?? {}) as { tenant?: Tenant; auth?: Auth };
		if (!tenant || !auth) throw new Error("A request reached the tools without a verified tenant");
		return createServer(tenant, auth);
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
			const requestId = request.headers.get("cf-ray") ?? crypto.randomUUID();
			const tenant =
				typeof userId === "string" && typeof orgId === "string"
					? await resolveTenant(env.DB, { orgId, userId, requestId })
					: null;
			if (!tenant) {
				return Response.json(
					{
						jsonrpc: "2.0",
						id: null,
						error: { code: -32003, message: "You no longer belong to this company. Connect again to choose another." },
					},
					{ status: 403 },
				);
			}
			return mcpHandler.fetch(verified, {
				authInfo: {
					token: "", // Already checked. The tools never need it, so they don't get it.
					clientId: typeof claims.client_id === "string" ? claims.client_id : "",
					scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
					extra: { tenant, auth },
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
