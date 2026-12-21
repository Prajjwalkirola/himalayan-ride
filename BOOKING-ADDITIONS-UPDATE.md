# Laadli Travels — package catalog and booking additions

Apply this patch to the combined full project checkpoint (through migration 0010). Back up your current working tree; extract into the existing project root, preserving directories. There are no environment files, database snapshots, deployment credentials or dependencies in this patch. If you modified any of the supplied source files after the previous full ZIP, merge them instead of blindly overwriting.

## What changed

- Tour Packages shows published owner-controlled packages only. Empty catalogs no longer promote the earlier custom-tour builder. The owner still needs to configure prices, photographs and publication state of drafts in Admin > Packages.
- The package detail and booking forms no longer offer a preliminary customization action. Customers can request additions after creating an existing booking. The general ride booking form remains available.
- Find My Booking requests the private tracking link through the existing email and Turnstile verification. A saved valid tracking link also works. Never disclose a booking merely from the reference and email address.
- On the tracking page, the customer can request extra stops or services and view the owner's replies. Requests are saved against the exact booking. A maximum of ten requests (500 characters each) per booking is permitted, only while pending/quoted/confirmed and before pickup. Requests for completed, cancelled or already-started trips are blocked. Retries of the same form submission are deduplicated.
- Admin > Booking additions shows pending requests, booking references, notification delivery status and response controls.
- The owner receives an independently retryable Gmail notification when configured. The message contains only the reference and a dashboard instruction. Owner replies appear on the customer's tracking page. No automatic revision of fare, reservation interval, vehicle, or payment occurs; arrange actual changes separately.
- Migration 0011 is additive. No previous migration is changed.

## Local commands

Stop dev servers, back up the source and local database, apply the patch to the current project directory, and run:

    pnpm db:migrate
    pnpm typecheck
    pnpm test
    pnpm build
    pnpm dev

Use the same frontend and backend ports (4321 and 8787). Test with synthetic records and an owner-controlled test mailbox. Open Admin > Packages, publish an owner-approved package, submit a test booking, open its private link from its confirmation or Find My Booking, request an addition, and reply from Admin > Booking additions. Refresh tracking to see the reply. If browser tests are installed, run `pnpm test:e2e` (includes new smoke tests).

## Turnstile on localhost

The visible widget's connection error can come from an unreachable Cloudflare endpoint, a blocked script, or a site-key/hostname mismatch. The security gate was not removed. For isolated local test data, Cloudflare documents these passing testing keys (never use in production; restore real keys before production build):

apps/web/.env:
PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA

apps/api/.dev.vars:
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
TURNSTILE_HOSTNAME=127.0.0.1,localhost

Do not replace unrelated environment values. Restart the local server. Internet access to Cloudflare is still needed. Test keys do not prevent configured Gmail credentials from sending real email; use your own test mailbox and test bookings only.

Official guide: https://developers.cloudflare.com/turnstile/troubleshooting/testing/

## Verification

All 136 unit/local D1 integration tests passed, including the add-on authorization, duplicate handling, owner response, cancellation, and mocked Gmail retry/deduplication test. The API source and integration type checks, tooling type check, changed TypeScript ESLint files and Astro check passed. The Astro static build generated 27 pages; Wrangler Worker dry run and Pages Functions build passed. A browser smoke run was blocked by a missing Chromium executable; new browser tests are included but not verified here. Real Turnstile, live Gmail, production deployment and the earlier standard-package no-requotation workflow and distinct recipient email addresses are not verified or implemented by this patch. The location picker was not modified.
