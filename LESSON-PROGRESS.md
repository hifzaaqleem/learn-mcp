# Lesson progress

- Step: 06, Production data tools on Neon (`step-06-neon-production/`)
- Last finished: instruction 5, `create_order` built, one transaction, 182 tests pass
- Waiting for the learner: commit instruction 5
- Next: instruction 6, row-level security. First ask: why filter by company in the database too, when every query already does
- Before deploying: run `db:migrate:live` (006 and later), add the step 06 Google redirect address, set the live Worker secrets
- After first sign-in: run the seed script with the new company ID
- Understood: without its `org_id` filter, a query shows every company's rows. Check again: which roles skip row-level security (lesson 19.8)
