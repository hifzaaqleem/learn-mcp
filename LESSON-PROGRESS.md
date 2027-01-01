# Lesson progress

- Step: 06, Production data tools on Neon (`step-06-neon-production/`)
- Last finished: instruction 4, `list_orders` and `get_sales_summary` built, 161 tests pass, index on the dev branch
- Waiting for the learner: commit instruction 4
- Next: instruction 5, `create_order`. First ask: what if saving fails after the order but before its lines
- Before deploying: run `db:migrate:live` (006 and later), add the step 06 Google redirect address, set the live Worker secrets
- After first sign-in: run the seed script with the new company ID
- Understood: without its `org_id` filter, a query shows every company's rows. Check again: which roles skip row-level security (lesson 19.8)
