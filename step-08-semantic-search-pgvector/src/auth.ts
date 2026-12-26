import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { jwt, organization } from "better-auth/plugins";
import { fetchClientMetadata, isKnownClientHost } from "./client-metadata.ts";
import { currentRole, ensureCompany, listCompanies } from "./companies.ts";

/** The permission an app needs to use the tools. */
export const TOOLS_SCOPE = "mcp:tools";
/** The token's claim that names the company the person chose when they connected. */
export const COMPANY_CLAIM = "org_id";

export interface AuthSettings {
	DB: D1Database;
	BETTER_AUTH_URL: string;
	BETTER_AUTH_SECRET: string;
}

export const mcpAddress = (settings: Pick<AuthSettings, "BETTER_AUTH_URL">) => `${settings.BETTER_AUTH_URL}/mcp`;

/**
 * Builds the sign-in server. Workers tie open work to one request, so make a new one for
 * each request and never keep it at module level.
 * `database` is only for the command-line tool that writes the migrations.
 */
export function createAuth(settings: AuthSettings, database: BetterAuthOptions["database"] = settings.DB) {
	const db = settings.DB;
	// Without its secret the server could not seal sessions safely, so refuse to run at all.
	if ((settings.BETTER_AUTH_SECRET ?? "").length < 32) throw new Error("BETTER_AUTH_SECRET is missing or too short");
	return betterAuth({
		database,
		baseURL: settings.BETTER_AUTH_URL,
		secret: settings.BETTER_AUTH_SECRET,
		// Only our own pages may start a sign-in.
		trustedOrigins: [settings.BETTER_AUTH_URL],
		emailAndPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 128 },
		// Slows down password guessing. Counted in the database, because each running copy of
		// the Worker has its own memory.
		rateLimit: { enabled: true, storage: "database" },
		advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
		// Better Auth's own session tokens are signed with the same key as our access tokens,
		// so don't hand them out (Better Auth's MCP guide says to turn both of these off).
		disabledPaths: ["/token"],
		databaseHooks: {
			session: {
				create: {
					// Every sign-in starts in a company the person belongs to.
					before: async (session) => {
						const user = await db
							.prepare('SELECT id, name FROM "user" WHERE id = ?')
							.bind(session.userId)
							.first<{ id: string; name: string }>();
						if (!user) return;
						const [company] = await ensureCompany(db, user);
						return { data: { ...session, activeOrganizationId: company?.id } };
					},
				},
			},
		},
		plugins: [
			jwt({ disableSettingJwtHeader: true }),
			organization({
				allowUserToCreateOrganization: false,
				creatorRole: "admin",
				// Anyone can type any email when signing up, so an invitation opens only for an
				// address that has been confirmed to be theirs.
				requireEmailVerificationOnInvitation: true,
			}),
			// The OAuth server that Claude and ChatGPT sign in through.
			mcp({
				resource: mcpAddress(settings), // Tokens work at this address only.
				loginPage: "/sign-in",
				consentPage: "/consent",
				scopes: ["openid", "profile", "email", "offline_access", TOOLS_SCOPE],
				grantTypes: ["authorization_code", "refresh_token"], // Always a person, never a machine.
				accessTokenExpiresIn: 600, // A signed token can't be cancelled, so keep it short.
				// The older registration route, for apps without a metadata document. Anyone can
				// register, so the consent page shows where the answer will be sent.
				allowDynamicClientRegistration: true,
				allowUnauthenticatedClientRegistration: true,
				clientRegistrationDefaultApplicationType: "infer",
				clientRegistrationDefaultScopes: ["openid", "offline_access", TOOLS_SCOPE],
				clientRegistrationAllowedScopes: ["openid", "profile", "email", "offline_access", TOOLS_SCOPE],
				postLogin: {
					page: "/choose-company",
					// Ask when there is a real choice, or when the current company no longer applies.
					shouldRedirect: async ({ user, session, isContinuation }) => {
						const companies = await listCompanies(db, user.id);
						const active = companies.some((company) => company.id === session.activeOrganizationId);
						return !active || (!isContinuation && companies.length > 1);
					},
					// Ties the approval, and every token made from it, to the chosen company.
					consentReferenceId: async ({ user, session }) => {
						const orgId = session.activeOrganizationId;
						if (typeof orgId !== "string" || !(await currentRole(db, orgId, user.id))) {
							throw new APIError("FORBIDDEN", { message: "Choose a company you belong to" });
						}
						return orgId;
					},
				},
				// Runs for every token, refreshes included, so a removed person can't renew access.
				customAccessTokenClaims: async ({ user, referenceId }) => {
					if (!user || !referenceId || !(await currentRole(db, referenceId, user.id))) {
						throw new APIError("BAD_REQUEST", {
							error: "invalid_grant",
							error_description: "This person no longer belongs to the company they chose",
						});
					}
					return { [COMPANY_CLAIM]: referenceId };
				},
			}),
			// The preferred way for Claude and ChatGPT to identify themselves.
			cimd({
				fetchClientMetadataResource: fetchClientMetadata,
				metadataProfile: "mcp-2026-07-28",
				isMetadataDocumentUrlAllowed: isKnownClientHost,
			}),
		],
	});
}

export type Auth = ReturnType<typeof createAuth>;
