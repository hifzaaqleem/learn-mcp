import type { Auth } from "./auth.ts";
import { type Company, findRole, listCompanies } from "./companies.ts";
import { callAuth, escapeHtml, follow, isFromOurPages, page, problem, redirect } from "./pages.ts";
import { findCompanyProvider, type SsoProvider } from "./sso.ts";

// Where a company's admin connects their identity provider. It is a page and not an MCP tool
// because it takes a client secret, which must never pass through a chat.
export const SSO_PAGE = "/company-sso";

export async function handleSsoPage(request: Request, auth: Auth, db: D1Database): Promise<Response> {
	if (request.method !== "GET" && request.method !== "POST") {
		return new Response(null, { status: 405, headers: { allow: "GET, POST" } });
	}
	if (request.method === "POST" && !(await isFromOurPages(request, auth))) {
		return problem("This form was sent from another site.", 403);
	}
	const session = await auth.api.getSession({ headers: request.headers });
	if (!session) {
		if (request.method === "GET") {
			return page(
				"Company sign-in",
				`<p>Sign in as an admin of your company to set this up.</p>
				<form method="post"><button>Continue with Google</button></form>`,
			);
		}
		const body = { provider: "google", callbackURL: SSO_PAGE, errorCallbackURL: SSO_PAGE };
		return follow(await callAuth(auth, request, "/sign-in/social", body));
	}

	const companies = await listCompanies(db, session.user.id);
	const company = companies.find(({ id }) => id === session.session.activeOrganizationId);
	// Checked on every request, like the tools do.
	if (!company || (await findRole(db, session.user.id, company.id)) !== "admin") {
		return problem("Only an admin of the company can set up company sign-in.", 403);
	}
	const provider = await findCompanyProvider(db, company.id);
	if (request.method === "POST") return submit(await request.formData(), request, auth, company, provider);
	if (!provider) return page("Company sign-in", setupForm(company));
	return page("Company sign-in", await status(company, provider, request, auth));
}

function setupForm(company: Company): string {
	const field = (name: string, label: string, attributes: string) =>
		`<p><label>${label}<br><input name="${name}" required autocomplete="off" ${attributes}></label></p>`;
	return `<p>Let the staff of <strong>${escapeHtml(company.name)}</strong> sign in with their company account. Everyone who does becomes a member of this company.</p>
		<form method="post">
			${field("domain", "Email domain", 'placeholder="example.com"')}
			${field("issuer", "Issuer address from your identity provider", 'type="url" placeholder="https://example.okta.com"')}
			${field("clientId", "Client ID", "")}
			${field("clientSecret", "Client secret", 'type="password"')}
			<button name="action" value="register">Save</button>
		</form>`;
}

async function status(company: Company, provider: SsoProvider, request: Request, auth: Auth) {
	const { baseURL } = await auth.$context;
	const callback = `${baseURL}/sso/callback/${provider.providerId}`;
	const details = `<p>Company: <strong>${escapeHtml(company.name)}</strong><br>
		Identity provider: <code>${escapeHtml(provider.issuer)}</code><br>
		Email domain: <code>${escapeHtml(provider.domain)}</code></p>
		<p>In your identity provider, set the redirect address to <code>${escapeHtml(callback)}</code></p>`;
	const remove = `<form method="post"><button name="action" value="remove">Remove</button></form>`;
	if (provider.domainVerified) return `<p>Company sign-in is on.</p>${details}${remove}`;

	// Returns the current code, or a new one once the old one is a week old.
	const { domainVerificationToken } = await auth.api.requestDomainVerification({
		body: { providerId: provider.providerId },
		headers: request.headers,
	});
	const record = `_better-auth-token-${provider.providerId}.${provider.domain}`;
	return `<p>Not on yet. First prove that the domain is yours.</p>${details}
		<p>Add this TXT record to your domain's DNS settings, then check it.</p>
		<p>Name: <code>${escapeHtml(record)}</code><br>
		Value: <code>${escapeHtml(domainVerificationToken)}</code></p>
		<form method="post"><button name="action" value="verify">Check the record</button></form>${remove}`;
}

async function submit(
	form: FormData,
	request: Request,
	auth: Auth,
	company: Company,
	provider: SsoProvider | null,
): Promise<Response> {
	const text = (name: string) => String(form.get(name) ?? "").trim();
	const action = form.get("action");
	let result: Response;
	if (action === "register" && !provider) {
		result = await callAuth(auth, request, "/sso/register", {
			providerId: `sso-${crypto.randomUUID().slice(0, 8)}`,
			// The company comes from the session, never from the form.
			organizationId: company.id,
			issuer: text("issuer"),
			domain: text("domain").toLowerCase(),
			oidcConfig: { clientId: text("clientId"), clientSecret: text("clientSecret") },
		});
	} else if (provider && (action === "verify" || action === "remove")) {
		const path = action === "verify" ? "/sso/verify-domain" : "/sso/delete-provider";
		result = await callAuth(auth, request, path, { providerId: provider.providerId });
	} else {
		return redirect(SSO_PAGE);
	}
	if (result.ok) return redirect(SSO_PAGE);
	const { message } = (await result.json().catch(() => ({}))) as { message?: string };
	return problem(message ?? "That didn't work. Go back and try again.");
}
