# Laadli Travels — tour package details and customization update

Apply this source-only patch to the **HimalayanRide-Latest(2).zip** project revision. Back up your existing repository first. The patch contains changed/new files only; it deliberately excludes your real environment files, secrets, production deployment configuration, vendor assets and generated outputs. If your local code is newer, compare changes rather than blindly overwriting it.

## Run locally first

1. Extract this archive into the existing project root, preserving its folders. Review the changes with Git.
2. Run `pnpm install --frozen-lockfile` if needed. Use the pnpm version from package.json.
3. Run `pnpm db:migrate` (new migration 0009_package_details.sql is additive).
4. Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm build` and `pnpm test:e2e`. The existing repo may need formatting and earlier test updates; do not suppress security or integration failures. Run `pnpm exec playwright install chromium` if required.
5. Run `pnpm dev`. Open the admin portal > Packages. Select a draft and supply verified photographs, price, pickup/duration, itinerary, inclusions, exclusions and publication dates before publishing. Ten requested package drafts are included. Existing published packages remain unchanged except for additive catalogue defaults.
6. Upload photographs using the existing Portfolio tab and publish only photographs you own or have permission to display. In Packages, select published photos or enter existing local image paths (first is cover, up to six). Photos for Kainchi Dham, Rishikesh and other destinations not already available in the supplied archive must be added by the owner; there are no stock photo substitutes or temporary external image URLs.
7. Visit /packages, click View package, then Request this package or Customize this package. Choose proposed trip dates and add requirements. Standard fixed quotations only auto-issue when the existing conditions match and no customization is requested. Changes remain pending for owner review. The original package name, price, itinerary and customization flag are snapshotted atomically with the booking. The listed package fare is not a paid amount or final revised fare.
8. Test photography request, confirmation, cancellation and completion. Owner receives request notification; customer receives the corresponding status notification if Gmail configured. Failed deliveries are retried with a bounded attempt count. Use test email addresses and isolated data. Existing Gmail settings, owner authentication and Turnstile stay in place.

## Production update

Before deployment, verify local checks, take an encrypted D1 backup, check migration compatibility in preview, and apply the additive migration in the configured production Worker environment with your existing Wrangler deployment config. Then deploy the Worker and frontend together according to the existing deployment guide. Do not expose the new code against an older database. The package feature does not introduce a new paid account or payment gateway. No remote actions or real email sends were performed by ChatGPT.

## Verification and limits

Executed `python scripts/check-package-migration.py`: all ten migrations, foreign-key integrity, package snapshot, expired package transactional rollback, photography queue and description checks passed in isolated SQLite. This is not a D1 integration test. Dependency install failed because the environment lacked offline registry metadata; TypeScript, lint, build, browser tests and live email delivery have **not** been verified. The original drizzle snapshots cover only initial phases; subsequent migrations, including 0009, remain hand-authored SQL (do not generate destructive schema changes from stale snapshots). No real customer data is included in the patch. Gallery image upload uses the existing Portfolio flow rather than a separate storage service.
