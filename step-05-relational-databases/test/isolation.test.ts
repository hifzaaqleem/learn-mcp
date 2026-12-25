// Who may see a company's members. That sales stay private is tested in test/db/sales.test.ts.
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, expect, it } from "vitest";
import type { CompanyMember } from "../src/companies.ts";
import type { Identity } from "../src/identity.ts";
import { addMember, applyMigrations, makeToken, mcpRequest } from "./helpers.ts";

interface Reply {
	result: {
		isError?: boolean;
		content: { text: string }[];
		structuredContent: { members: CompanyMember[] };
	};
}

// ali and sara work together. omar is in another company.
let ali: Identity;
let sara: Identity;

beforeAll(applyMigrations);
beforeEach(async () => {
	ali = await addMember("admin");
	sara = await addMember("member", ali.companyId);
	await addMember("admin");
});

async function listMembers(who: Identity) {
	const response = await exports.default.fetch(
		mcpRequest(
			"tools/call",
			{ name: "list_company_members", arguments: {} },
			{ token: await makeToken(who) },
		),
	);
	return ((await response.json()) as Reply).result;
}

it("lists an admin's own company, and nobody else's", async () => {
	const { structuredContent } = await listMembers(ali);
	const found = structuredContent.members.map(({ email, role }) => [email, role]);
	expect(found.sort()).toEqual(
		[
			[`${ali.userId}@example.com`, "admin"],
			[`${sara.userId}@example.com`, "member"],
		].sort(),
	);
});

it("refuses the admin tool to a member, and to an admin who was just demoted", async () => {
	const refused = await listMembers(sara);
	expect(refused.isError).toBe(true);
	expect(refused.content[0]?.text).toContain("403 Forbidden");
	expect(refused.content[0]?.text).not.toContain("@example.com");

	await env.AUTH_DB.prepare("UPDATE member SET role = 'member' WHERE userId = ?")
		.bind(ali.userId)
		.run();
	expect((await listMembers(ali)).content[0]?.text).toContain("403 Forbidden");
});
