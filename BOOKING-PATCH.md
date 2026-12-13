# Booking integration checkpoint — not production approved

This is a partial source update, not a fully verified deployment. Existing migrations and lockfile are unchanged. Do not overwrite your local secrets or deployment configuration. Extract into a new folder and copy your private configuration locally from the old project. Do not upload secrets to GitHub.

Added public booking readiness and submission endpoints, server-side Turnstile verification, request size limits, shared validation, idempotency reuse, reference display and a read-only owner inbox at /admin. Existing database triggers enqueue owner notifications. No new dependencies.

## Local verification

Use Node 22.24.0 and pnpm 10.32.1. Run `pnpm install --frozen-lockfile`, `pnpm db:migrate`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm build`, and `pnpm test:e2e` (install Playwright browsers if needed). Existing E2E expectations about disabled endpoints and admin pages may need updating; do not treat failures as passes. Run `pnpm dev`.

Preserve existing Gmail variables and add TURNSTILE_SECRET_KEY, TURNSTILE_HOSTNAME (hostname only), OWNER_ACCESS_TOKEN (64 lowercase hex characters generated securely, e.g. `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`). Add PUBLIC_TURNSTILE_SITE_KEY to web .env. Use a separate local Turnstile configuration and matching hostname; never deploy test credentials. Owner token is a temporary single-owner bearer credential, not a full session system. Do not share it. The inbox is read-only, lists the latest 100 requests, and clears its token after each fetch.

The public booking flags remain off by default. Do not enable production flags yet. Actual verified vehicle seating capacity, an active vehicle record, correct Turnstile settings, valid Gmail credentials, and owner access are prerequisites. No remote DB changes were made. For local tests use synthetic data only. Existing quote/reservation logic is not wired to an owner UI. Tracking, inquiries, full owner sessions, quote/confirmation actions, rate limiting, retention deletion, and production Gmail OAuth are not completed. Review privacy policy for actual business practice before launch.

## Verification performed in the authoring environment

Five changed TypeScript/TSX files passed TypeScript transpile syntax checks only. Full dependency install/build/typecheck/browser/integration tests could not be run: environment Node 22.16.0, no installed pnpm/dependencies, registry request did not complete. No live email, Turnstile, or Cloudflare deployment was tested. Existing tests were not rewritten to conceal failures. Treat this as a development checkpoint.
