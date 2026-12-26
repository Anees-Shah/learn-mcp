import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { type Auth, type AuthSettings, TOOLS_SCOPE } from "./auth.ts";
import { type Company, ensureCompany } from "./companies.ts";
import { escapeHtml, page } from "./html.ts";

// The pages a person sees while connecting Claude or ChatGPT. They are plain forms with no
// scripts. Each form posts here, and we pass the request on to Better Auth.

const SCOPE_TEXT: Record<string, string> = {
	[TOOLS_SCOPE]: "Read your company's sales data and add orders. If you are an admin: also manage its settings, policies and people",
	openid: "Know which account you are",
	profile: "See your name",
	email: "See your email address",
	offline_access: "Stay connected until you remove it",
};

const ORIGIN_ERROR = "Please go back to the app and start connecting again.";

const hidden = (name: string, value: string) =>
	`<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`;
const errorBox = (text?: string) => (text ? `<p class="error" role="alert">${escapeHtml(text)}</p>` : "");

/** The signed details of the app's request, exactly as Better Auth put them in the page's address. */
async function signedRequest(auth: Auth, raw: string): Promise<URLSearchParams | null> {
	const params = new URLSearchParams(raw);
	const signed = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
	const query = new URLSearchParams([...params].filter(([key]) => signed.has(key)));
	const { secret } = await auth.$context;
	return (await verifyOAuthQueryParams(query.toString(), secret)) ? query : null;
}

/** Calls one of Better Auth's own endpoints as the person whose browser sent `request`. */
function callAuth(auth: Auth, settings: AuthSettings, request: Request, path: string, body: object, cookie?: string) {
	const headers = new Headers({ "content-type": "application/json", origin: settings.BETTER_AUTH_URL });
	const cookies = cookie ?? request.headers.get("cookie");
	if (cookies) headers.set("cookie", cookies);
	// Better Auth counts attempts per network address.
	const address = request.headers.get("cf-connecting-ip");
	if (address) headers.set("cf-connecting-ip", address);
	return auth.handler(
		new Request(`${settings.BETTER_AUTH_URL}/api/auth${path}`, { method: "POST", headers, body: JSON.stringify(body) }),
	);
}

interface AuthReply {
	url?: string;
	message?: string;
	error_description?: string;
}
const reply = async (response: Response) => (await response.json().catch(() => ({}))) as AuthReply;

/** Sends the browser on, and carries over any cookies Better Auth set. */
function goTo(location: string, ...from: Response[]): Response {
	const headers = new Headers({ location, "cache-control": "no-store" });
	for (const response of from) {
		for (const cookie of response.headers.getSetCookie()) headers.append("set-cookie", cookie);
	}
	return new Response(null, { status: 303, headers });
}

function signInPage(query: string, error?: string, status = 200): Response {
	const credentials = `
		<label>Email <input type="email" name="email" required autocomplete="email"></label>`;
	return page(
		"Sign in to Stockroom",
		`${errorBox(error)}
		<form method="post" action="/sign-in">${hidden("oauth_query", query)}${credentials}
			<label>Password <input type="password" name="password" required autocomplete="current-password"></label>
			<button name="action" value="sign-in">Sign in</button>
		</form>
		<details><summary>Create an account</summary>
			<p>This is a practice app. Use a made-up name, email and password.</p>
			<form method="post" action="/sign-in">${hidden("oauth_query", query)}
				<label>Name <input type="text" name="name" required maxlength="80" autocomplete="name"></label>${credentials}
				<label>Password (10 characters or more) <input type="password" name="password" required minlength="10" maxlength="128" autocomplete="new-password"></label>
				<button name="action" value="sign-up">Create account</button>
			</form>
		</details>`,
		status,
	);
}

async function signIn(request: Request, auth: Auth, settings: AuthSettings, form: URLSearchParams): Promise<Response> {
	const query = form.get("oauth_query") ?? "";
	const creating = form.get("action") === "sign-up";
	const name = (form.get("name") ?? "").trim().slice(0, 80);
	if (creating && !name) return signInPage(query, "Enter your name.", 400);

	const response = await callAuth(auth, settings, request, creating ? "/sign-up/email" : "/sign-in/email", {
		email: (form.get("email") ?? "").trim(),
		password: form.get("password") ?? "",
		...(creating ? { name } : {}),
		...(query ? { oauth_query: query } : {}),
	});
	const result = await reply(response);
	if (response.status === 429) return signInPage(query, "Too many tries. Wait a minute, then try again.", 429);
	if (!response.ok) return signInPage(query, result.message ?? "That didn't work. Please try again.", 400);
	return goTo(query && result.url ? result.url : "/signed-in", response);
}

function chooseCompanyPage(companies: Company[], query: string, error?: string): Response {
	// Nothing is ticked to start with, so nobody ends up in the wrong company by pressing Continue.
	const choices = companies
		.map(
			(company) =>
				`<label><input type="radio" name="company" value="${escapeHtml(company.id)}" required> ${escapeHtml(company.name)} (${company.role})</label>`,
		)
		.join("");
	return page(
		"Choose a company",
		`${errorBox(error)}<p>The app will work in this company only. To use another one, connect again.</p>
		<form method="post" action="/choose-company">${hidden("oauth_query", query)}${choices}<button>Continue</button></form>`,
		error ? 400 : 200,
	);
}

async function consentPage(
	request: Request,
	auth: Auth,
	user: { email: string },
	companies: Company[],
	company: Company | undefined,
	query: URLSearchParams,
): Promise<Response> {
	const clientId = query.get("client_id") ?? "";
	const client = await auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers: request.headers });
	const redirect = new URL(query.get("redirect_uri") ?? "");
	const scopes = (query.get("scope") ?? "").split(" ").filter(Boolean);
	const proof = clientId.startsWith("https://")
		? `<p>Its published address is <code>${escapeHtml(new URL(clientId).host)}</code>.</p>`
		: "<p>This app registered itself, so we can't confirm who made it.</p>";
	// The last page before the app gets access, so a wrong company must be easy to put right here.
	const another = companies.length > 1 ? ` <a href="/choose-company?${escapeHtml(query.toString())}">Choose a different company</a>` : "";
	return page(
		"Allow this app?",
		`<p>An app that calls itself <strong>${escapeHtml(client.client_name ?? "an unnamed app")}</strong> wants to use Stockroom for you.</p>
		${proof}
		<p>You will be sent to <code>${escapeHtml(redirect.host || redirect.href)}</code>. Allow this only if you were just connecting that app.</p>
		<p>Company: <strong>${escapeHtml(company?.name ?? "none")}</strong>${another}</p>
		<p>It will be able to:</p>
		<ul>${scopes.map((scope) => `<li>${escapeHtml(SCOPE_TEXT[scope] ?? scope)}</li>`).join("")}</ul>
		<form method="post" action="/consent">${hidden("oauth_query", query.toString())}
			<button name="answer" value="allow">Allow</button>
			<button name="answer" value="deny" class="plain">Don't allow</button>
		</form>
		<form method="post" action="/sign-out">${hidden("oauth_query", query.toString())}
			<p>Signed in as ${escapeHtml(user.email)}. <button class="plain">Use another account</button></p>
		</form>`,
	);
}

interface Invitation {
	id: string;
	company: string;
	role: string;
}

async function pendingInvitations(db: D1Database, email: string): Promise<Invitation[]> {
	const { results } = await db
		.prepare(
			`SELECT i.id, o.name AS company, i.role, i."expiresAt" FROM invitation i JOIN organization o ON o.id = i."organizationId"
			 WHERE i.email = ? AND i.status = 'pending' ORDER BY i."createdAt" DESC LIMIT 20`,
		)
		.bind(email.toLowerCase())
		.all<Invitation & { expiresAt: string }>();
	return results.filter((one) => new Date(one.expiresAt) > new Date());
}

/** Where a signed-in person accepts an invitation to a company. */
async function invitationsPage(request: Request, auth: Auth, settings: AuthSettings, form: URLSearchParams | null) {
	const session = await auth.api.getSession({ headers: request.headers });
	if (!session) return goTo("/sign-in");
	const { email, emailVerified } = session.user;
	const signedInAs = `<p>Signed in as ${escapeHtml(email)}.</p><form method="post" action="/sign-out"><button class="plain">Use another account</button></form>`;
	if (!emailVerified) {
		return page(
			"Your invitations",
			`<p>We haven't confirmed that this email address is yours, so we can't show its invitations. Ask the person who runs Stockroom to confirm it, then open this page again.</p>${signedInAs}`,
			form ? 403 : 200,
		);
	}
	const invitations = await pendingInvitations(settings.DB, email);
	if (form) {
		const chosen = invitations.find((one) => one.id === form.get("invitation"));
		// Better Auth checks the invitation, its email and its date again here.
		const accepted = chosen && (await callAuth(auth, settings, request, "/organization/accept-invitation", { invitationId: chosen.id }));
		if (!accepted?.ok) return page("Your invitations", `${errorBox("That invitation can't be used.")}${signedInAs}`, 400);
		return page(
			"You've joined",
			`<p>You are now in <strong>${escapeHtml(chosen?.company ?? "")}</strong>.</p><p>To work in it, disconnect Stockroom in Claude or ChatGPT, connect it again, and choose this company.</p>`,
		);
	}
	const list = invitations
		.map(
			(one) =>
				`<form method="post" action="/invitations">${hidden("invitation", one.id)}<p><strong>${escapeHtml(one.company)}</strong> (as ${escapeHtml(one.role)})</p><button>Join</button></form>`,
		)
		.join("");
	return page("Your invitations", `${list || "<p>You have no invitations.</p>"}${signedInAs}`);
}

/** Answers our own pages, or returns null when the address isn't one of them. */
export async function handlePage(request: Request, auth: Auth, settings: AuthSettings): Promise<Response | null> {
	const url = new URL(request.url);
	const path = url.pathname;
	if (!["/sign-in", "/sign-out", "/signed-in", "/choose-company", "/consent", "/invitations"].includes(path)) return null;
	if (request.method !== "GET" && request.method !== "POST") {
		return new Response("Method not allowed", { status: 405, headers: { allow: "GET, POST" } });
	}

	let form: URLSearchParams | null = null;
	if (request.method === "POST") {
		// Another website must not be able to press these buttons for a signed-in person.
		if (request.headers.get("origin") !== settings.BETTER_AUTH_URL) return page("Not allowed", `<p>${ORIGIN_ERROR}</p>`, 403);
		form = new URLSearchParams(await request.text());
		if (path === "/sign-in") return signIn(request, auth, settings, form);
		if (path === "/sign-out") {
			const response = await callAuth(auth, settings, request, "/sign-out", {});
			const query = form.get("oauth_query");
			return goTo(query ? `/sign-in?${query}` : "/sign-in", response);
		}
	}

	if (path === "/sign-in") return signInPage(url.search.slice(1));
	if (path === "/signed-in") {
		return page("You're signed in", "<p>You can close this page and go back to your app, or <a href=\"/invitations\">see your invitations</a>.</p>");
	}

	if (path === "/invitations") return invitationsPage(request, auth, settings, form);

	const query = await signedRequest(auth, form ? (form.get("oauth_query") ?? "") : url.search.slice(1));
	const session = await auth.api.getSession({ headers: request.headers });
	if (!query || !session || path === "/sign-out") {
		return page("Start again", `<p>This page has expired. ${ORIGIN_ERROR}</p>`, 400);
	}
	const companies = await ensureCompany(settings.DB, session.user);

	if (path === "/choose-company") {
		if (!form) return chooseCompanyPage(companies, query.toString());
		const chosen = companies.find((company) => company.id === form.get("company"));
		if (!chosen) return chooseCompanyPage(companies, query.toString(), "Choose one of your companies.");
		// Better Auth checks the membership again here.
		const active = await callAuth(auth, settings, request, "/organization/set-active", { organizationId: chosen.id });
		if (!active.ok) return chooseCompanyPage(companies, query.toString(), "That company can't be used. Choose another.");
		const next = await callAuth(auth, settings, request, "/oauth2/continue", {
			postLogin: true,
			oauth_query: query.toString(),
		});
		const { url: location } = await reply(next);
		return location ? goTo(location, active, next) : page("Start again", `<p>${ORIGIN_ERROR}</p>`, 400);
	}

	if (!form) {
		const company = companies.find((one) => one.id === session.session.activeOrganizationId);
		return consentPage(request, auth, session.user, companies, company, query);
	}
	const answer = await callAuth(auth, settings, request, "/oauth2/consent", {
		accept: form.get("answer") === "allow",
		oauth_query: query.toString(),
	});
	const { url: location } = await reply(answer);
	return location ? goTo(location, answer) : page("Start again", `<p>${ORIGIN_ERROR}</p>`, 400);
}
