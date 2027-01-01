-- Row-level security: Postgres itself hides every row of another company, also from a query that
-- forgot to ask for one company only. The server says which company it is in app.tenant_id, for
-- one transaction at a time (forTenant in src/db.ts).
--
--   ENABLE      turns the policies on, for everybody except the table's owner.
--   FORCE       turns them on for the owner too. Only a role with BYPASSRLS still skips them.
--   USING       the rows that a query may see, change or delete.
--   WITH CHECK  the rows that it may write.
--
-- If no company is set, current_setting gives NULL, or '' on a connection that was used before.
-- Neither is ever equal to a company, so such a query sees nothing.
--
-- The policies are for every role, not only for stockroom_app. So a later migration that reads or
-- changes rows must set the company too, one company at a time:
--   SELECT set_config('app.tenant_id', '<company id>', true);
DO $$
DECLARE
	business_table regclass;
BEGIN
	FOREACH business_table IN ARRAY ARRAY[
		'customers', 'categories', 'products', 'orders', 'order_items', 'staging.flat_sales'
	]::regclass[]
	LOOP
		EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', business_table);
		EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', business_table);
		EXECUTE format(
			'CREATE POLICY own_company ON %s FOR ALL TO PUBLIC
				USING (org_id = current_setting(''app.tenant_id'', true))
				WITH CHECK (org_id = current_setting(''app.tenant_id'', true))',
			business_table
		);
		-- TRUNCATE empties a table for all companies, and no policy applies to it. The server's role
		-- never had this right. Now the owner doesn't either.
		EXECUTE format('REVOKE TRUNCATE ON %s FROM PUBLIC, CURRENT_USER', business_table);
	END LOOP;
END $$;
