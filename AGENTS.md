# Himalayan Ride project instructions

- Read PROJECT_SPEC.md, SECURITY_REQUIREMENTS.md and DEVELOPMENT_ROADMAP.md before changing feature scope. Keep the documents aligned with architectural decisions.
- Operate within the approved phase and ₹0 budget. Use free plans without billing activation or paid upgrades. Recheck official quotas and compatibility before introducing infrastructure. External deployment, account changes and real email require owner authorization.
- Use Astro static pages, React islands only for interactions, Tailwind and strict TypeScript. Use a same-origin Cloudflare Pages gateway and a Hono Worker backed by Drizzle and D1. Share validation where it removes duplication. Keep dependencies and deployment services minimal.
- Work in Asia/Kolkata for civil travel times and persist UTC instants. Registered seating includes the driver. Verify actual capacity and channel details with owner-provided data before publishing.
- Put migration SQL and Drizzle metadata under version control. Test local D1 before any remote migration. Plan recoverable backups and safe rollback or forward fixes before on-disk schema changes.
- Enforce owner authentication and authorization in every protected backend handler. Validate untrusted input on the server and use parameterized SQL. Never collect identity or payment credentials. Keep secrets in protected bindings locally or remotely and keep customer data out of logs, URLs and fixtures.
- Preserve the distinction between a submitted request and a reserved vehicle. Write booking, history and outbox records atomically. Ensure overlap checks execute within the database write and test concurrent confirmations.
- Keep vehicle bookings, manual trips, maintenance and owner blocks in the same occupancy table. Apply half-open intervals, explicit repositioning and the snapshotted turnaround. Reject confirmation when capacity is unknown or unverified.
- Store UTC epoch seconds and integer INR paise. Keep scoped idempotency claims in the same D1 batch as the associated write. Keep Phase 2 owner operations internal until authenticated entry points are approved.
- Use the supplied reference as the composition guide. Publish only licensed photographs and verified claims. Label development imagery, and keep reviews empty until the owner approves genuine submissions.
- Run formatting, lint, strict type checks, unit tests, local D1 integration and the production build. Run Playwright for booking and UI changes. Include negative paths and responsive widths of 320, 375, 768, 1024 and 1440 px.
- Record what was verified and keep the lockfile in Git. Avoid fake records, temporary test adapters outside local development and unrequested deployment activity.
