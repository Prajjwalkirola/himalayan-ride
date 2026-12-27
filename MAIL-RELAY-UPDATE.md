# Laadli Travels – owner-authorized email relay

## What changes

- The Worker uses one selectable transport: `gmail` (existing default) or `apps-script`.
- All four existing notification queues use the selected transport. Owner booking and package notifications have an Open Admin Dashboard button (normal /admin login or existing authenticated session). Customer/package HTML, quotations, tracking links, and existing photography/addition notices are retained. Booking, payments and fleet logic are not rewritten.
- The existing PNG is embedded as an inline image with a simple MailApp content ID (the original Gmail MIME content ID is retained); the email contact is configured from environment variables, not hardcoded. Actual display depends on the recipient's mail client.
- No database migration, new dependency, purchased domain, or billing activation. The website privacy/terms disclosures now describe both supported transports.
- Signed HTTPS requests use stable event IDs, a 5-minute timestamp window and a locked Script Properties ledger. The relay does not read mail or store recipient/content in the ledger. IDs and outcomes are pruned after approximately 30 days on subsequent authenticated sends. An interrupted send can be uncertain: it is **not** automatically resent. No automatic fallback to Gmail (could duplicate emails).
- The consumer-account MailApp quota is currently 100 recipients per day, shared across the account's scripts, resetting 24 hours after the first request. Booking plus owner notification can consume two recipients; each subsequent email consumes another. Quota-related retry is delayed 24 hours and attempts remain bounded. Provider quotas, availability and authorization requirements may change. This is not a lifetime delivery guarantee or a way to bypass Google verification policies.

Official docs: [MailApp](https://developers.google.com/apps-script/reference/mail/mail-app), [quotas](https://developers.google.com/apps-script/guides/services/quotas), [web apps](https://developers.google.com/apps-script/guides/web), [authorization](https://developers.google.com/apps-script/guides/services/authorization), [ContentService](https://developers.google.com/apps-script/guides/content).

## Contact configuration (required before building/deploying)

Set the public values in the existing ignored `apps/web/.env` file; preserve its other settings. The ZIP installer accepts optional explicit --public-phone and --public-whatsapp arguments to update just those two web settings, with a local backup. No contact values are hardcoded in application source. Example for the confirmed call and WhatsApp number:

```dotenv
PUBLIC_BUSINESS_PHONE=+919997713409
PUBLIC_BUSINESS_WHATSAPP=+919997713409
PUBLIC_BUSINESS_EMAIL=himalyangobooking@gmail.com
```

If the public support inbox is different, enter the actual support address. In the existing ignored `apps/api/.dev.vars` file, set:

```dotenv
PUBLIC_BUSINESS_PHONE=+919997713409
PUBLIC_BUSINESS_EMAIL=himalyangobooking@gmail.com
MAIL_FROM_EMAIL=himalyangobooking@gmail.com
```

The Worker uses the public phone and email in outgoing correspondence. WhatsApp appears on the frontend. The Gmail API sender must be the actual authorized Gmail mailbox (or an authorized sending alias); `MAIL_FROM_EMAIL` is required **only for Gmail API transport**. It is not a substitute for the Gmail refresh token. The private `OWNER_NOTIFICATION_EMAIL` remains independent and is never used as a public support fallback. Apps Script sends from the account that deployed it, and uses the signed public support address for Reply-To if configured.

The admin email button uses the existing CUSTOMER_SITE_URL binding, which must be your authorized website origin (HTTPS in production), and contains no password, session token or booking identifier. Blank/invalid public contacts are omitted; the app does not fall back to hardcoded contact details. The frontend builds static HTML, so public .env changes require a new Pages build/deployment. Worker production bindings are separate from local .dev.vars; update the corresponding remote bindings. Never commit actual credential files. **Set MAIL_FROM_EMAIL before deploying this revision if Gmail is currently active**, or mail readiness will be disabled until configured.

## 1. Prepare the owner mailbox's Apps Script project

Sign in to **himalyangobooking@gmail.com** and open https://script.google.com/home. Create a new standalone project with a descriptive name (e.g. Laadli Travels Email Relay). Do not switch it into the old unverified Cloud project merely to avoid review. Follow Google's authorization prompts and any applicable verification requirements. Only the business owner authorizes the sender; customers never grant Google access.

1. Replace the initial editor Code.gs with `scripts/mail-relay/Code.gs` from this project.
2. In Project Settings, enable showing the manifest file. Replace appsscript.json with `scripts/mail-relay/appsscript.json`. This declares only the send-mail scope.
3. Generate a unique 32-byte secret in PowerShell:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

   Treat the output like a password. Do not send it in chat, screenshots, Git or frontend code.

4. In Apps Script Project Settings > Script properties, add `MAIL_RELAY_SECRET` with that exact secret.
5. Save. Select the function `authorizeMailer` in the editor, run it and authorize the requested send-only access as the mailbox owner. This does not send a message.
6. Deploy > New deployment > Web app. Execute as **Me** (business mailbox). Access: **Anyone** (unauthenticated HTTP callers), not "Anyone with Google account", because the Worker has no interactive Google session. The code itself requires a valid HMAC for every send. If Google does not allow this deployment type or requires review, stop and resolve that with Google; do not weaken the authorization.
7. If you installed an earlier relay script, update Code.gs and deploy a new version of the existing deployment before enabling the new signed Reply-To field. Preserve Script Properties and the delivery ledger. Copy the deployment URL ending in `/exec`. Keep the secret protected. Never use `/dev`. Only the apps-script transport uses this endpoint.

## 2. Send exactly one synthetic test message (optional but recommended)

Run from the project root. Use your own mailbox only. The script submits a single message and repeats the **same ID** to verify the relay suppresses duplicates. A second script execution creates a new test ID, so don't repeat blindly after an uncertain result.

```powershell
Set-Location "D:\HimalayanRide-Business"
$env:APPS_SCRIPT_MAIL_URL = Read-Host "Paste Apps Script /exec URL"
$env:APPS_SCRIPT_MAIL_SECRET = Read-Host "Paste relay signing secret"
node .\scripts\mail-relay\test-relay.mjs himalyangobooking@gmail.com --send
Remove-Item Env:APPS_SCRIPT_MAIL_URL,Env:APPS_SCRIPT_MAIL_SECRET
```

The test should print SENT and ALREADY_SENT. Check receipt and the embedded logo in Gmail (also spam). If unknown or failed, check Apps Script Executions and your mailbox before retrying. Do not share the URL, secret, execution data, signed requests or message contents. A provider acceptance does not prove final inbox receipt.

## 3. Local testing (do not use the production relay for test bookings)

Leave the existing local `.dev.vars` untouched unless deliberately configuring a separate development deployment, with a separate secret and an authorized sender. For local Apps Script testing add these entries to the ignored `apps/api/.dev.vars` file and set the actual values privately:

```dotenv
MAIL_TRANSPORT=apps-script
APPS_SCRIPT_MAIL_URL=
APPS_SCRIPT_MAIL_SECRET=
```

Do not replace the other bindings. Local automated tests mock both providers; no actual email is sent.

```powershell
Set-Location "D:\HimalayanRide-Business"
pnpm typecheck
pnpm test
pnpm build
```

For a production Pages build, restore real production Turnstile **public** site key and site URL, not local test configuration. Never expose a secret key.

## 4. Production deployment (only when the smoke test succeeds)

No D1 migration or reset is needed. First verify local code and the current production Worker configuration. Add the new secrets **before selecting the transport**. The old Gmail bindings may remain (not used in Apps Script mode).

```powershell
Set-Location "D:\HimalayanRide-Business\apps\api"
pnpm exec wrangler secret put PUBLIC_BUSINESS_PHONE --env production --config wrangler.deploy.jsonc
pnpm exec wrangler secret put PUBLIC_BUSINESS_EMAIL --env production --config wrangler.deploy.jsonc
pnpm exec wrangler secret put MAIL_FROM_EMAIL --env production --config wrangler.deploy.jsonc
pnpm exec wrangler secret put APPS_SCRIPT_MAIL_URL --env production --config wrangler.deploy.jsonc
pnpm exec wrangler secret put APPS_SCRIPT_MAIL_SECRET --env production --config wrangler.deploy.jsonc
pnpm exec wrangler deploy --env production --config wrangler.deploy.jsonc
pnpm exec wrangler secret put MAIL_TRANSPORT --env production --config wrangler.deploy.jsonc
```

At the first prompts enter your confirmed public call number, public support email and authorized Gmail sender address. At the last prompt enter `apps-script`. Verify binding names with `wrangler secret list` (not their values). The old Gmail configuration is still selectable. Do not switch transports while mail is actively processing; ideally pause new requests during cutover and check existing uncertain rows. An old Gmail send with an unknown outcome may already have been delivered, and is not deduplicated by the new relay.

Rebuild and deploy Pages for the updated public policy after checking the production site configuration:

```powershell
Set-Location "D:\HimalayanRide-Business\apps\web"
pnpm build
Get-ChildItem .\dist -Recurse -File -Include *.js,*.html |
  Select-String -SimpleMatch "1x00000000000000000000AA" -List |
  Select-Object -ExpandProperty Path
# If the previous command prints any file, stop and correct the production Turnstile configuration.
pnpm exec wrangler pages deploy dist --project-name=laadlitravels --branch=main
(Invoke-RestMethod -Uri "https://laadlitravels.pages.dev/api/v1/health").data
(Invoke-RestMethod -Uri "https://laadlitravels.pages.dev/api/v1/bookings/readiness").enabled
```

Readiness checks configuration presence and shape, not Google acceptance. Test a new booking using owner-controlled synthetic customer details and a valid available date; check acknowledgement, admin queue, quotation and tracking emails. Wait for the existing five-minute scheduled delivery. Test photos and package mail separately if needed. No new feedback/review automation or booking state change was introduced.

## 5. Monitoring and rollback

View the admin notifications and Apps Script execution history. Cloudflare D1 status aggregates (no customer data):

```powershell
Set-Location "D:\HimalayanRide-Business\apps\api"
pnpm exec wrangler d1 execute DB --remote --env production --config wrangler.deploy.jsonc --command "SELECT status,COUNT(*) AS total FROM notification_outbox GROUP BY status; SELECT status,COUNT(*) AS total FROM customer_outbox GROUP BY status; SELECT status,COUNT(*) AS total FROM photography_outbox GROUP BY status; SELECT mail_status,COUNT(*) AS total FROM booking_additions GROUP BY mail_status;"
```

SENT means provider acceptance, not inbox confirmation. A DEAD_LETTER or UNCERTAIN outcome needs owner review; never mass-reset old outbox records or delete script properties to force re-delivery. In particular, old failed Gmail mail might already have reached the recipient. The relay's duplicate protection is bounded to the lifetime of its existing ledger. Do not retry old sends after that window without checking delivery.

To select the old transport, run `pnpm exec wrangler secret put MAIL_TRANSPORT --env production --config wrangler.deploy.jsonc` in apps/api and enter `gmail`. Do so only after verifying the previous Gmail API authorization still works and accounting for ambiguous outstanding sends. Disable the Apps Script deployment and revoke its authorization if you retire it. Rotating the relay secret can be done by changing the protected script property and the matching Worker secret (brief delivery failures may retry); preserve the ledger.

Before committing, check `git status --short` and `git diff --check`. Check the staged file paths for secrets or backups. Commit only source and docs; do not push credentials or customer data.
