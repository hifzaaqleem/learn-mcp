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

export type Role = "admin" | "member";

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
	return row?.role === "admin" || row?.role === "member" ? row.role : null;
}
