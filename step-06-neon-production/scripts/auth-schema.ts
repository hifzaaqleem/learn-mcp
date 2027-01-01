// Used only by "npm run auth:generate", never by the Worker. Better Auth's CLI runs in Node,
// where D1 doesn't exist, so it reads our real settings against an empty SQLite database.
import { DatabaseSync } from "node:sqlite";
import { createAuth } from "../src/auth.ts";

export const auth = createAuth({
	AUTH_DB: new DatabaseSync(":memory:") as unknown as D1Database,
	BETTER_AUTH_URL: "http://localhost:5173",
	BETTER_AUTH_SECRET: "only-for-generating-the-schema-not-a-secret",
	GOOGLE_CLIENT_ID: "unused",
	GOOGLE_CLIENT_SECRET: "unused",
	SSO_PROVIDER_ORIGINS: "",
});
