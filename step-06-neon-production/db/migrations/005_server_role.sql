-- The role that the server connects as. It can read the sales and add orders, and nothing else.
--
-- It is made here and not in the Neon console on purpose. A role from the console joins
-- neon_superuser and gets BYPASSRLS, and such a role skips every row-level security policy.
--
-- The password is random and nobody ever sees it, so nobody can sign in yet. To get a real one,
-- reset it in the Neon console (Branches > the branch > Roles). Git must never hold a password.
DO $$
BEGIN
	EXECUTE format(
		'CREATE ROLE stockroom_app LOGIN NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L',
		'Aa1-' || gen_random_uuid() || gen_random_uuid()
	);
END $$;

GRANT USAGE ON SCHEMA public, staging TO stockroom_app;

-- Named one by one, not ALL TABLES, so a new table stays closed until somebody opens it.
GRANT SELECT ON customers, categories, products, orders, order_items, staging.flat_sales
	TO stockroom_app;

-- create_order adds to these two. No tool changes or deletes anything.
GRANT INSERT ON orders, order_items TO stockroom_app;
