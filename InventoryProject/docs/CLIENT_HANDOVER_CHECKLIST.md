# Client handover checklist

Written 2026-12-01. Items marked (ASK) need the client or an accountant; (OWNER) need the owner's hands. Nothing here was run; check each against the live setup.

## 1. A separate production database (OWNER)
The dev database mixes seeded history (2023-2026) with test sales. The client must start on a clean one.
1. Create a new Supabase project for the client (new URL, new service-role key).
2. In the SQL editor run `docs/database/supabase_schema.sql`, then the phase files in number order. Check that `supabase_schema.sql` already covers a phase before re-running it (every `phase*.sql` should be safe to repeat; confirm by reading its first lines).
   - Required: phase1 to phase8, phase10, phase11, phase13. `phase8_rls_lockdown.sql` is what stops the public anon key from reading the database directly, so do not skip it.
   - phase9 adds a column that phase12 drops again: skip both on a fresh database.
   - Do NOT run `seed_*.sql`, `backfill_*.sql` or `categorize_raw_materials.sql` on the client's database. Those are demo or one-off data fixes.
3. Server env (`server/.env.example`): new `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, a NEW long random `JWT_SECRET`, `CLIENT_URL`. Never reuse the dev keys.
4. Create the client's Owner account with a strong password (the dev `owner` and `miki` accounts must not exist there). (OWNER: confirm how the first Owner row is created; the repo has no documented step for it.)
5. The `pos-proofs` private bucket is auto-created by the server on the first ID-photo upload; the service-role key needs storage permission.
6. Commit the SQL files: `docs/database/*` is gitignored, so right now only the owner's laptop has them.

## 2. Backups (OWNER)
- Check the client's Supabase plan: do daily backups exist, and for how long are they kept? Free plans have none.
- Do one test restore into a scratch project and write down how long it took.

## 3. BIR / receipts (ASK)
Ask the client's accountant whether a custom POS may issue receipts under BIR rules (POS registration, official receipt format, Senior/PWD discount reporting). Until answered, tell the client in writing that receipts from this system are not BIR-registered.

## 4. Internet outage (ASK)
This POS needs a connection to work. Agree with the client what the cafe does when it drops (paper log, mobile data hotspot) and who to call.

## 5. Handover paperwork
- One-page Owner guide: roles, how to reset a password, how to change a Manager PIN (6 to 8 digits), who to call.
- Written agreement on hosting cost and support.
- Tell the client the system runs as a single server instance and has no error alerting yet.
