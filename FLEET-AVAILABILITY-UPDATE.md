# Laadli Travels — fleet availability and legal update

## Install in your existing project (Windows PowerShell)

Stop running local development servers with Ctrl+C. This is a source patch, not a replacement project. It preflights source and migration compatibility, and backs up changed source files before writing. If preflight reports divergent source, stop and share the named file(s); do not force an overwrite.

```powershell
$zip = "$env:USERPROFILE\Downloads\LaadliTravels-Fleet-Legal-Update.zip"
$temp = Join-Path $env:TEMP "LaadliFleet-$([guid]::NewGuid())"
Expand-Archive -LiteralPath $zip -DestinationPath $temp
node "$temp\install.mjs" "D:\HimalayanRide-Business"
if ($LASTEXITCODE -ne 0) { throw "Patch failed; stop here." }
Set-Location "D:\HimalayanRide-Business"
pnpm db:migrate
pnpm dev
```

Open http://127.0.0.1:4321/admin and sign in with your existing local account. No reset or new credentials are needed. Check Calendar, Bookings, Privacy Policy, Terms and Cancellation Policy. The public telephone number changes to +91 99977 13409; existing WhatsApp and email are intentionally unchanged.

## Behavior

- Confirmation and maintenance block only their assigned vehicle. Vehicle IDs distinguish cars even when model names match. Existing per-vehicle SQL overlap and cancellation-release protections are retained.
- Completion records server time when admin completes an in-progress trip, releases the unused part of its planned reservation, and preserves the original dates, quotations, and payment history. Availability begins after actual end + snapshotted turnaround (normally 60 minutes) and any explicit repositioning buffer. Later reservations remain intact. Legacy, unambiguous early completions are corrected by migration 0013.
- Extend confirmed/in-progress bookings by choosing a later end in the admin booking view. The system rejects stale or conflicting extensions, preserving maintenance and other reservations. No automatic fare change or separate extension email is added. Customer tracking shows the revised schedule.
- Overdue, in-progress cars are unavailable until the owner extends/completes the trip. New conflicting reservations are rejected. If a late completion would conflict with existing occupancy, the owner must resolve that conflict before marking completed; it is not silently overridden. Start is permitted only during the reserved service window and when no other ride is in progress.
- Fleet calendar displays current status, current booking, scheduled/actual end, next available slot, and upcoming reservations per vehicle, in IST. Refresh occurs every minute while visible; the list displays up to 30 future slots per vehicle; next-availability uses the full schedule. Only authenticated admin sees the calendar.
- Existing legal policy wording is retained if the original LegalDocument pages are installed; otherwise the earlier legal pages are included. The corrected responsive document layout applies to all three. No new claim of legal certification or compliance is made; the owner should review business terms and actual data retention.
- No new package, hosting service, recurring cost, or secret. No changes made to Gmail configuration and no deployment included.

## Local verification

Test a 5-day synthetic booking, start it within its reserved window, complete early, and inspect calendar. Check 60-minute buffer and try confirming another trip at or after it. Confirm a different vehicle with identical model name at the same time. Try an extension that overlaps maintenance/another booking; verify rejected, original details preserved. Also check overdue/late trips, and cancellation. Do not create test bookings in production or send real customer emails without permission.

## Production (only after local checks)

The patch does not modify the live site. Use the existing production configuration and keep your secrets. Build first and back up the production D1 database to a secured location outside the Git repository. The backup contains sensitive data; never upload or commit it.

```powershell
Set-Location "D:\HimalayanRide-Business"
pnpm build
Set-Location "D:\HimalayanRide-Business\apps\api"
pnpm exec wrangler d1 migrations list DB --remote --env production --config wrangler.deploy.jsonc
# Verify the existing database/environment and make a recoverable backup before proceeding.
pnpm exec wrangler d1 migrations apply DB --remote --env production --config wrangler.deploy.jsonc
pnpm exec wrangler deploy --env production --config wrangler.deploy.jsonc
Set-Location "D:\HimalayanRide-Business\apps\web"
pnpm exec wrangler pages deploy dist --project-name=laadlitravels --branch=main
```

Check the live /api/v1/health, owner calendar, customer booking flow, and legal pages after deployment. Review and commit source only. The new database migration must precede Worker deployment. Restore source from installer backup only if necessary; do not assume restoring source reverts a database migration. For a migrated database, use a reviewed forward fix or verified backup recovery rather than dropping tables or history.

## Scope and limits

This source patch was built on the available Laadli Travels project through migration 0012. Production and your Windows working tree have not been accessed. The installer supports the known raw and formatted source variants and will stop safely if affected code differs. A browser visual check was unavailable in the build environment.

### Verification performed on the available source

- Full Vitest suite: 145 tests passed across 13 files, including concurrent reservations and legacy migration.
- API strict TypeScript, integration test TypeScript, Astro check, frontend build and Worker bundle verification passed.
- Installer tested on raw and formatted baselines, an already-installed legal update, repeated installation, and an incompatible source conflict (no writes). Existing environment files and unrelated source edits were preserved.
