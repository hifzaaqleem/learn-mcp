import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { Auth } from "./auth.ts";
import { type Company, listCompanies } from "./companies.ts";
import { findProviderForEmail } from "./sso.ts";

// The three pages a person sees while connecting an app: sign in, choose a company, approve.
// They are plain HTML forms with no JavaScript.
const PAGES = ["/sign-in", "/select-company", "/consent"];

const SCOPE_TEXT: Record<string, string> = {
	openid: "Know which account you signed in with",
	email: "See your email address",
	offline_access: "Stay connected until you disconnect it",
	sales:
		"Read your company's sales, including its customers' names and cities, add new orders, and, if you are an admin, see who is in your company",
};

export const isPagePath = (pathname: string) => PAGES.includes(pathname);

// Names and addresses come from strangers, so they must never be read as HTML.
export function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export function page(title: string, body: string, status = 200): Response {
	const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} - Stockroom Sales</title>
<style>
	:root { color-scheme: light dark; }
	input { font: inherit; width: 100%; box-sizing: border-box; padding: .5rem; margin: .25rem 0; }
	body { font: 16px/1.5 system-ui, sans-serif; max-width: 26rem; margin: 10vh auto; padding: 0 1rem; }
	button { font: inherit; padding: .6rem 1rem; margin: .25rem .25rem .25rem 0; cursor: pointer; }
	code { overflow-wrap: anywhere; }
</style>
</head>
<body><main><h1>${escapeHtml(title)}</h1>${body}</main></body>
</html>`;
	return new Response(html, {
		status,
		headers: {
			"content-type": "text/html; charset=utf-8",
			"cache-control": "no-store",
			// No scripts, and no other site may show these pages in a frame. There is no
			// form-action rule because browsers would then block the way back to the app.
			"content-security-policy":
				"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
			"x-content-type-options": "nosniff",
			// Keeps the sign-in details in the address from leaking to other sites.
			"referrer-policy": "same-origin",
		},
	});
}

export const problem = (text: string, status = 400) =>
	page("Something went wrong", `<p>${escapeHtml(text)}</p>`, status);

const START_AGAIN = "This sign-in link is not valid or has expired. Go back to your app and connect again.";

// Better Auth signs the app's request and passes it along in the page address. Only the
// signed parts are kept, so nobody can change the app, address or permissions on the way.
async function readSignedQuery(url: URL, auth: Auth): Promise<URLSearchParams | undefined> {
	const signed = new Set(["sig", "ba_param", ...url.searchParams.getAll("ba_param")]);
	const query = new URLSearchParams([...url.searchParams].filter(([key]) => signed.has(key)));
	const { secret } = await auth.$context;
	return (await verifyOAuthQueryParams(query.toString(), secret)) ? query : undefined;
}

// Goes through Better Auth's own endpoints, so its origin check and rate limits still apply.
export function callAuth(auth: Auth, request: Request, path: string, body: object): Promise<Response> {
	const headers = new Headers({ "content-type": "application/json", accept: "application/json" });
	for (const name of ["cookie", "origin", "user-agent", "cf-connecting-ip"]) {
		const value = request.headers.get(name);
		if (value) headers.set(name, value);
	}
	return auth.handler(
		new Request(new URL(`/api/auth${path}`, request.url), {
			method: "POST",
			headers,
			body: JSON.stringify(body),
		}),
	);
}

// Better Auth answers with JSON that says where to go next. Turn it into a real redirect.
export async function follow(response: Response): Promise<Response> {
	const result = response.ok ? ((await response.json()) as { url?: string }) : {};
	if (!result.url) {
		console.error("sign-in step failed", response.status);
		return problem(START_AGAIN);
	}
	return redirect(result.url, response);
}

export function redirect(location: string, cookiesFrom?: Response): Response {
	const headers = new Headers({ location, "cache-control": "no-store" });
	for (const cookie of cookiesFrom?.headers.getSetCookie() ?? []) headers.append("set-cookie", cookie);
	return new Response(null, { status: 303, headers });
}

// Another site must not be able to press these buttons for the user.
export async function isFromOurPages(request: Request, auth: Auth): Promise<boolean> {
	const { baseURL } = await auth.$context;
	return request.headers.get("origin") === new URL(baseURL).origin;
}

export async function handlePage(request: Request, auth: Auth, db: D1Database): Promise<Response> {
	const url = new URL(request.url);
	if (request.method !== "GET" && request.method !== "POST") {
		return new Response(null, { status: 405, headers: { allow: "GET, POST" } });
	}
	const query = await readSignedQuery(url, auth);
	if (!query) return problem(START_AGAIN);

	if (request.method === "GET") return showPage(url.pathname, query, request, auth, db);

	if (!(await isFromOurPages(request, auth))) {
		return problem("This form was sent from another site.", 403);
	}
	return submitPage(url.pathname, query, await request.formData(), request, auth, db);
}

async function showPage(
	pathname: string,
	query: URLSearchParams,
	request: Request,
	auth: Auth,
	db: D1Database,
): Promise<Response> {
	if (pathname === "/sign-in") {
		return page(
			"Sign in",
			`<p>Sign in to connect your sales data.</p>
			<form method="post"><button>Continue with Google</button></form>
			<p>Or use your company account:</p>
			<form method="post">
				<label>Work email<br><input name="email" type="email" required autocomplete="email"></label>
				<button name="action" value="company">Continue</button>
			</form>`,
		);
	}

	const session = await auth.api.getSession({ headers: request.headers });
	if (!session) return problem(START_AGAIN, 401);
	const companies = await listCompanies(db, session.user.id);
	const account = `<p>Signed in as ${escapeHtml(session.user.email)}.</p>
		<form method="post"><button name="action" value="switch">Use a different account</button></form>`;

	if (pathname === "/select-company") {
		return page("Choose a company", `${companyForm(companies)}${account}`);
	}

	const company = companies.find(({ id }) => id === session.session.activeOrganizationId);
	if (!company) return problem(START_AGAIN);
	const clientId = query.get("client_id") ?? "";
	const client = await auth.api.getOAuthClientPublic({
		query: { client_id: clientId },
		headers: request.headers,
	});
	const scopes = (query.get("scope") ?? "").split(" ").filter(Boolean);
	return page(
		"Connect an app",
		`<p>An app that calls itself <strong>${escapeHtml(client.client_name ?? "Unnamed app")}</strong> wants to use the sales data of <strong>${escapeHtml(company.name)}</strong>.</p>
		<p>${whoIsAsking(clientId)} You will be sent to <code>${escapeHtml(destination(query.get("redirect_uri") ?? ""))}</code>.</p>
		<p>It will be able to:</p>
		<ul>${scopes.map((scope) => `<li>${escapeHtml(SCOPE_TEXT[scope] ?? scope)}</li>`).join("")}</ul>
		<form method="post">
			<button name="action" value="allow">Allow</button>
			<button name="action" value="deny">Don't allow</button>
		</form>${account}`,
	);
}

function companyForm(companies: Company[]): string {
	if (companies.length === 0) {
		return "<p>You are no longer in any company. Sign in again to continue.</p>";
	}
	const buttons = companies.map(
		({ id, name }) =>
			`<button name="company" value="${escapeHtml(id)}">${escapeHtml(name)}</button>`,
	);
	return `<p>The app will only see the sales of the company you choose.</p>
		<form method="post">${buttons.join("")}</form>`;
}

// An app can call itself anything. Its web address is the part it can't fake.
function whoIsAsking(clientId: string): string {
	return URL.canParse(clientId)
		? `Its identity comes from <code>${escapeHtml(new URL(clientId).host)}</code>.`
		: "<strong>This app registered itself, so its name is not verified.</strong> Continue only if you started this and recognise the address.";
}

function destination(redirectUri: string): string {
	return (URL.canParse(redirectUri) && new URL(redirectUri).host) || redirectUri;
}

async function submitPage(
	pathname: string,
	query: URLSearchParams,
	form: FormData,
	request: Request,
	auth: Auth,
	db: D1Database,
): Promise<Response> {
	const oauth_query = query.toString();
	const action = form.get("action");

	if (action === "switch") {
		return redirect(`/sign-in?${oauth_query}`, await callAuth(auth, request, "/sign-out", {}));
	}
	if (pathname === "/sign-in") {
		const next = { callbackURL: "/sign-in", errorCallbackURL: "/sign-in", oauth_query };
		if (action !== "company") {
			return follow(await callAuth(auth, request, "/sign-in/social", { provider: "google", ...next }));
		}
		const email = String(form.get("email") ?? "");
		const provider = await findProviderForEmail(db, email);
		if (!provider) return problem("Company sign-in isn't set up for this email address. Go back and try again.");
		return follow(
			await callAuth(auth, request, "/sign-in/sso", {
				providerId: provider.providerId,
				loginHint: email,
				...next,
			}),
		);
	}
	if (pathname === "/select-company") {
		// Better Auth refuses a company the user isn't in.
		const chosen = await callAuth(auth, request, "/organization/set-active", {
			organizationId: String(form.get("company")),
		});
		if (!chosen.ok) return problem("You are not in that company.", 403);
		return follow(
			await callAuth(auth, request, "/oauth2/continue", { postLogin: true, oauth_query }),
		);
	}
	if (action !== "allow" && action !== "deny") return problem(START_AGAIN);
	return follow(
		await callAuth(auth, request, "/oauth2/consent", { accept: action === "allow", oauth_query }),
	);
}
