/** Makes any text safe to show in a page. Use it for everything we didn't write ourselves. */
export function escapeHtml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

const STYLE = `
:root{color-scheme:light dark}
body{font:16px/1.5 system-ui,sans-serif;max-width:26rem;margin:8vh auto;padding:0 1.25rem}
h1{font-size:1.4rem}
label{display:block;margin:.9rem 0}
input[type=text],input[type=email],input[type=password]{display:block;width:100%;box-sizing:border-box;padding:.6rem;font:inherit;border:1px solid #8888;border-radius:.4rem}
button{font:inherit;padding:.6rem 1.1rem;border-radius:.4rem;border:1px solid #1f6f54;background:#1f6f54;color:#fff;cursor:pointer}
button.plain{background:none;color:inherit;border-color:#8888}
.error{border-left:4px solid #c0392b;padding:.4rem .8rem}
details{margin-top:2rem}
code{overflow-wrap:anywhere}
`;

/** `body` must already be safe HTML. */
export function page(title: string, body: string, status = 200): Response {
	const nonce = crypto.randomUUID();
	return new Response(
		`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title><style nonce="${nonce}">${STYLE}</style></head><body><main><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`,
		{
			status,
			headers: {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "no-store",
				// No scripts at all, and no other site may show these pages inside its own.
				// form-action must allow the app's address too: Chrome applies it to the redirect
				// that follows "Allow", and desktop apps listen on this computer.
				"content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'`,
				"x-frame-options": "DENY",
				"x-content-type-options": "nosniff",
				"referrer-policy": "same-origin",
			},
		},
	);
}
