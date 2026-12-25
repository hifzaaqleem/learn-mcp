// A Client ID Metadata Document (CIMD) is a public JSON page that describes an AI app. The
// app's client_id is the page's URL, so this server must fetch a URL that a stranger sent.
// That is risky: a bad URL could point somewhere private. Better Auth's ready-made fetcher
// checks and pins the IP address, but it needs Node. A Worker's fetch can't do that, so this
// one only ever contacts the two hosts we chose, whatever the request says.
const TRUSTED_CLIENT_HOSTS = ["claude.ai", "chatgpt.com"];

const REDIRECTS = [301, 302, 303, 307, 308];

export function isTrustedClientUrl(value: string): boolean {
	if (!URL.canParse(value)) return false;
	const url = new URL(value);
	// An exact match, so claude.ai.example.com and evil-claude.ai both fail.
	return url.protocol === "https:" && url.port === "" && TRUSTED_CLIENT_HOSTS.includes(url.hostname);
}

// Also used for the public keys ChatGPT signs with, which its document links to.
export async function fetchClientMetadata(
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<Response> {
	const url = input instanceof Request ? input.url : String(input);
	if (!isTrustedClientUrl(url)) throw new TypeError("Client metadata host is not allowed");

	const response = await fetch(url, {
		method: init?.method,
		headers: init?.headers,
		signal: init?.signal,
		// Workers don't support redirect: "error", so stop at the redirect and refuse it below.
		redirect: "manual",
	});
	// 304 Not Modified isn't a redirect. It means the copy we already have is still good.
	if (REDIRECTS.includes(response.status)) {
		throw new TypeError("Client metadata must not redirect");
	}
	return response;
}
