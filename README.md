# Himalayan Ride

For the December 27 SEO update, current verification results and safe upgrade instructions, see [SEO-REVIEW.md](SEO-REVIEW.md). The historical phase notes below do not supersede that review.

Himalayan Ride is a private, driver-operated travel service based in Bhimtal and Nainital. Phase 2 adds an internal D1 booking, quote, reservation, offline payment and outbox foundation alongside the static customer site and browser-only trip draft. Public booking, inquiry submission, tracking, owner sign-in and email delivery are later phases.

## Local development

The workspace was tested with Node.js 22.23.4 and the pnpm version from `package.json`. Git is used for revision history. PowerShell users can run `corepack.cmd` and `pnpm.cmd` when script execution policy blocks the PowerShell shims.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm dev
```

Open [the local website](http://127.0.0.1:4321), [the same-origin health endpoint](http://127.0.0.1:4321/api/v1/health), or [the direct local Worker endpoint](http://127.0.0.1:8787/api/v1/health). Astro proxies `/api` during local development and preview. The read-only [owner layout preview](http://127.0.0.1:4321/admin) exists in dev mode with a loopback listener. It contains no customer information and is excluded from the static production build. Both production entry points deny owner access at this phase.

`pnpm db:generate` creates versioned SQL and snapshots after schema changes. Review the generated SQL before `pnpm db:migrate`. Phase 2 preserves Phase 1 rows and seeds one disabled-by-default business policy. Fleet, owner and customer records are left for authorized entry. The Worker uses local Wrangler persistence with a local-only database ID. Health returns 503 if its database table is missing. [Migration procedure](docs/DATABASE_ARCHITECTURE.md#migration-and-recovery)

## Configuration

Copy [the web placeholder file](apps/web/.env.example) to `apps/web/.env` only when you have owner-approved values. Shell environment variables also work. Restart Astro after changes.

| Variable                   | Purpose                                                                                                                                                              |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUBLIC_SITE_URL`          | Approved canonical HTTPS origin, without credentials, a path, a query or a fragment. Leave unset on local and preview builds for noindex and a closed robots policy. |
| `PUBLIC_BUSINESS_PHONE`    | Public Indian mobile number including +91.                                                                                                                           |
| `PUBLIC_BUSINESS_WHATSAPP` | Public WhatsApp number including +91.                                                                                                                                |
| `PUBLIC_BUSINESS_EMAIL`    | Owner-approved public email address.                                                                                                                                 |
| `API_LOCAL_ORIGIN`         | Optional bare HTTP or HTTPS loopback origin, defaulting to http://127.0.0.1:8787.                                                                                    |

The [Worker example](apps/api/.dev.vars.example) lists the names reserved for future Turnstile and Gmail work. It is optional for this checkpoint. Use ignored `.dev.vars` for disposable local secrets and Wrangler secrets for authorized remotes. Static frontend variables are public. The vehicle, regional content and contact presentation live in `apps/web/src/config/business.ts`.

## Verification

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm db:migrate
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
pnpm audit:deps
```

`pnpm test` includes the Vitest unit and local workerd D1 suites. Use `pnpm test:integration` to rerun the migration, integrity and concurrency tests. The fixtures use nonpersistent D1 bindings. `pnpm build` outputs the Astro site, performs a Worker dry run and bundles the Pages Functions. Playwright verifies the built site through Wrangler Pages on port 4322 and an isolated local Worker on port 8788. Set `HIMALAYAN_BROWSER_CHANNEL=chrome` to use installed Chrome. The GitHub workflow runs checks without deploying.

## Deployment architecture

Cloudflare Pages serves static output from `apps/web/dist`. Astro emits HTML files so the extensionless Pages URLs agree with navigation links, canonical URLs and sitemap entries. Only `/api` and `/admin` invoke the gateway. The `API` binding points to an environment-specific Worker with public Worker and Worker preview URLs disabled. Continue to apply protected headers in the Function and Worker because Pages static headers apply to static assets.

Before an authorized rollout, register an available free Pages project, create distinct preview and production D1 databases, copy `apps/api/wrangler.deploy.example.jsonc` to an ignored `wrangler.deploy.jsonc`, and enter each actual database ID. Check the Pages project name and service bindings in `apps/web/wrangler.jsonc`. The example Worker names use the Wrangler environment suffixes. Keep preview and production secrets and data separate. Approved release sequence:

1. Validate the named environment and review migrations. Take an encrypted export of any real database before migration.
2. Apply remote migrations with Wrangler from `apps/api` using `wrangler d1 migrations apply DB --remote --env <environment> --config wrangler.deploy.jsonc`. Deploy the corresponding Worker using `wrangler deploy --env <environment> --config wrangler.deploy.jsonc`.
3. Build the frontend with indexing enabled only on the approved production origin. From `apps/web`, deploy the built `dist` with `wrangler pages deploy dist --project-name <name> --branch <branch>` after confirming the branch-to-environment mapping. Check the service binding, preview protection, HTTPS, readiness and owner route denial on the selected hostname before traffic.
4. To back up remotely, use `wrangler d1 export DB --remote --env <environment> --config wrangler.deploy.jsonc --output <encrypted-storage-staging-path>`. Keep exports outside the repository on encrypted storage with restricted access. To verify restore, apply the dump to an isolated empty database with `wrangler d1 execute <restore-database> --remote --file <export-path>`, confirm schema and sample counts, and review deletion obligations before any cutover. For point-in-time recovery, verify D1 Time Travel settings and restore an approved target only under an incident plan. [D1 Time Travel and backups](https://developers.cloudflare.com/d1/reference/time-travel/)

## Free plan limits

- Pages Free currently lists 500 builds per month. Static requests are free and unlimited. Function and Worker traffic share the Workers Free daily allowance of 100,000 requests. Check current CPU and invocation limits before adding owner authentication and scheduled processing. [Pages limits](https://developers.cloudflare.com/pages/platform/limits/) · [Pages pricing](https://developers.cloudflare.com/pages/functions/pricing/) · [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- D1 Free lists 5 million rows read and 100,000 rows written per day, 5 GB total and 10 databases. Review per-database limits and monitor quota use. Turnstile Free supports up to 20 widgets. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) · [Turnstile plans](https://developers.cloudflare.com/turnstile/plans/)
- Google documents no billing account requirement for Standard Tier REST API access. Gmail has its own method quotas and sending limits. Google documents updated quota enforcement from April 1, 2027. Stay on Standard Tier and monitor limits. Gmail send requires sensitive-scope consent. For external apps in Testing, refresh tokens for Gmail scopes normally expire after seven days. Verify the dedicated account’s approval path and token lifecycle before relying on delivery. If stable authorized Gmail delivery is unavailable, use the owner dashboard as the free source for new requests while delivery is unavailable. [Google Workspace usage tiers](https://developers.google.com/workspace/guides/quota-usage-tiers) · [Gmail quotas](https://developers.google.com/workspace/gmail/api/guides/quotas) · [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) · [Google OAuth token lifetimes](https://developers.google.com/identity/protocols/oauth2)
- Keep GitHub CI usage within the private repository's included quota and verify Cloudflare limits at release time. [GitHub Actions billing and usage](https://docs.github.com/en/actions/concepts/billing-and-usage)

See [the project specification](PROJECT_SPEC.md), [the security requirements](SECURITY_REQUIREMENTS.md), [the roadmap](DEVELOPMENT_ROADMAP.md) and [photograph credits](docs/IMAGE_CREDITS.md).
