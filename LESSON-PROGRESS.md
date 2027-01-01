# Lesson progress

- Step: 06, Production data tools on Neon (`step-06-neon-production/`)
- Last finished: instruction 6, row-level security, `forTenant`, data matrix and query check, 257 tests pass, 006 and 007 on the dev branch
- Waiting for the learner: commit and push instruction 6 (`NOTES.md` explanations are written)
- Next: instruction 7, deploy and test in Claude and ChatGPT
- Before deploying: run `db:migrate:live` (006 and later), add the step 06 Google redirect address, set the live Worker secrets
- After first sign-in: run the seed script with the new company ID
- Understood: a query without its `org_id` filter shows every company; an order and its lines are one transaction; FORCE binds the owner but not a role with BYPASSRLS
