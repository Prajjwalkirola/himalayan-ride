# Setup and verification checkpoint

This is an incomplete source package based exclusively on the owner's original archive. It is not approved for commercial launch. Public booking and admin endpoints remain deliberately disabled. No customer data should be collected yet.

1. Install the Node version specified by `.nvmrc` and pnpm version in `package.json`.
2. Run `corepack enable`, `pnpm install --frozen-lockfile`, and `node scripts/setup.mjs` from the root.
3. Edit `apps/web/.env` with your public contact details and actual HTTPS Pages origin. Leave PUBLIC_SITE_URL blank for local development if needed.
4. Configure local Gmail credentials in `apps/api/.dev.vars` only if testing mail. Never commit this file. The new notification processor sends minimal owner-only booking notices; Gmail OAuth and scheduled delivery have not been tested.
5. Run `pnpm db:migrate`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm build` and `pnpm test:e2e` after installing Playwright browsers as required by the existing README.
6. Run `pnpm dev` to preview locally.

## Production preparation (not a launch approval)

Create separate D1 databases for preview and production, replace UUID placeholders in `apps/api/wrangler.deploy.jsonc`, and confirm the Pages service binding matches the deployed Worker name. Set Gmail secrets using Wrangler secret commands for the production environment, not public frontend variables. The example production Worker configuration includes a five-minute cron for notifications. Confirm Gmail OAuth scope `https://www.googleapis.com/auth/gmail.send`, consent configuration and refresh-token validity. Verify actual free-tier quotas before deployment.

## Remaining blockers

- Owner authentication, admin API and functional dashboard.
- Public booking, availability, inquiries, tracking, quote acceptance and spam protection.
- Real vehicle capacity, contact details, policies and owner-approved photos.
- Dependency installation, type checking, full builds, browser tests and real D1/Gmail integration verification.
- Notification processor requires review and tests (including retries and duplicate delivery); no exactly-once delivery guarantee.

## Checks executed in this environment

Both existing SQL migrations executed successfully on Python SQLite with foreign keys enabled. Integrity check returned `ok`; foreign-key check returned no rows. Setup script created all three files successfully. pnpm installation was blocked by npm registry DNS/network failure; no full build or automated application tests were executed. SQLite checks are not a substitute for Wrangler/D1 tests.

## Alternative mail transport

See [MAIL-RELAY-UPDATE.md](MAIL-RELAY-UPDATE.md) for the optional owner-authorized Apps Script MailApp relay, setup, quotas, test and rollback. The default remains Gmail API until explicitly selected. Set the authorized `MAIL_FROM_EMAIL` binding in Gmail mode; use public contact environment settings in both web and API as documented in the relay guide. No schema migration is required.
