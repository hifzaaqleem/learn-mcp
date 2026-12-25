import { z } from "zod";

// Better Auth's organization plugin calls a company an "organization". Its tables are in D1.

export interface Company {
	id: string;
	name: string;
}

export async function listCompanies(db: D1Database, userId: string): Promise<Company[]> {
	const { results } = await db
		.prepare(
			`SELECT o.id, o.name FROM organization o
			 JOIN member m ON m.organizationId = o.id
			 WHERE m.userId = ? ORDER BY m.createdAt, o.id`,
		)
		.bind(userId)
		.all<Company>();
	return results;
}

// The first person in a company is its admin.
export async function createPersonalCompany(db: D1Database, userId: string): Promise<Company> {
	const user = await db
		.prepare(`SELECT name FROM user WHERE id = ?`)
		.bind(userId)
		.first<{ name: string }>();
	const company = { id: crypto.randomUUID(), name: `${user?.name || "My"} (personal)` };
	const now = new Date().toISOString();
	// A batch is all or nothing, so a failure can't leave a company without its admin.
	await db.batch([
		db
			.prepare(`INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`)
			.bind(company.id, company.name, `personal-${company.id}`, now),
		db
			.prepare(
				`INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, 'admin', ?)`,
			)
			.bind(crypto.randomUUID(), company.id, userId, now),
	]);
	return company;
}

export const roleSchema = z.enum(["admin", "member"]);
export type Role = z.infer<typeof roleSchema>;

export const companyMemberSchema = z.object({
	name: z.string(),
	email: z.string(),
	role: roleSchema,
});
export type CompanyMember = z.infer<typeof companyMemberSchema>;

// The user's role in this company now, or null if they aren't in it. A role we don't know
// counts as not being in it.
export async function findRole(
	db: D1Database,
	userId: string,
	companyId: string,
): Promise<Role | null> {
	const row = await db
		.prepare(`SELECT role FROM member WHERE userId = ? AND organizationId = ?`)
		.bind(userId, companyId)
		.first<{ role: string }>();
	return roleSchema.safeParse(row?.role).data ?? null;
}

// The organization plugin allows at most 100 members in a company, so this needs no pages.
export async function listMembers(db: D1Database, companyId: string): Promise<CompanyMember[]> {
	const { results } = await db
		.prepare(
			`SELECT u.name, u.email, m.role FROM member m
			 JOIN user u ON u.id = m.userId
			 WHERE m.organizationId = ? ORDER BY u.name, u.email LIMIT 100`,
		)
		.bind(companyId)
		.all<CompanyMember>();
	return results;
}
