# Laadli Travels with Travel Films

This full source includes the package, destination photo and booking addition updates through migration 0011. No earlier ZIP is needed. Previous checkpoint documents are historical.

## Updating your Windows project

Stop pnpm dev. Extract this ZIP into a separate temporary folder. In PowerShell open the extracted LaadliTravels directory. Review Update-Existing.ps1, then run it with .\Update-Existing.ps1 to update D:\HimalayanRide-Business. It checks the changed files against either previous version, stops on edits it cannot safely merge and backs up files before copying. It never deletes project files. If script execution is disabled, manually compare the files listed in update-files.json. Keep your .env, .dev.vars, wrangler.deploy.jsonc, local D1 state and Git folder. Back up D1 separately before migrations.

From the existing project root run pnpm db:migrate, pnpm test, pnpm build and pnpm dev. Use API_LOCAL_ORIGIN=http://127.0.0.1:8787 in apps/web/.env. For a new checkout use Node 22.23.4 or compatible, pnpm 10.32.1, pnpm install --frozen-lockfile and node scripts/setup.mjs first. Configure your private credentials and owner account before testing bookings.

## Changes

Travel Films is the sixth service. /travel-films uses the existing photography team calendar, verification, owner inbox and mail queue. View film requests in Admin > Photography. Photo credits for all eight routes are in the footer under Image credits. Photography choices include couples, families and travel. Vehicle and travel service labels have been cleaned up.

137 automated tests passed with local D1, including a synthetic film request and notification queue check. The frontend generated 29 pages. Worker dry run and Pages Functions compilation passed. Browser rendering, real Turnstile, production configuration and real Gmail delivery remain unverified. This release does not include the location picker, separate recipient mailboxes or the revised fixed-price confirmation process. No hosted changes were made.
