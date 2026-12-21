// Claude and ChatGPT identify themselves with a public document at an https address
// (a Client ID Metadata Document). Our sign-in server fetches it, so these rules stop a
// stranger from using us to reach addresses they couldn't reach themselves.

// A Worker can't check which computer a name leads to before it connects. So we only
// fetch from app makers we know. Other apps can still use the older registration route.
const KNOWN_HOSTS = new Set(["claude.ai", "claude.com", "chatgpt.com"]);

export function isKnownClientHost(clientIdUrl: string | URL): boolean {
	const url = new URL(clientIdUrl);
	return url.protocol === "https:" && url.port === "" && KNOWN_HOSTS.has(url.hostname);
}

export async function fetchClientMetadata(input: string | URL | Request, init?: RequestInit): Promise<Response> {
	const url = input instanceof Request ? input.url : input;
	if (!isKnownClientHost(url)) throw new Error("This address is not on the list of known apps");
	// Better Auth asks for redirect: "error", which Workers don't support. "manual" hands the
	// redirect back instead of following it, and we refuse it here.
	// 304 is not a redirect: it means "the copy you already have is still right".
	const response = await fetch(url, {
		method: "GET",
		headers: init?.headers,
		signal: init?.signal ?? AbortSignal.timeout(5000),
		redirect: "manual",
	});
	if (response.status >= 300 && response.status < 400 && response.status !== 304) {
		await response.body?.cancel();
		throw new Error(`The app's document redirected (HTTP ${response.status}), which is not allowed`);
	}
	return response;
}
