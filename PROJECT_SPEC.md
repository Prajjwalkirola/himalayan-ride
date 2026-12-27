# Himalayan Ride specification

Himalayan Ride is a commercial private-car and travel service based in Bhimtal, Nainital, Uttarakhand. The initial driver-operated vehicle is a Toyota Innova Crysta. Customers browse services, plan or enquire about trips, request a quotation and submit or track a booking without requiring an account. The owner manages bookings and availability and receives operational email. The fleet model supports additional vehicles.

## Budget and architecture

Target ₹0 for setup, monthly and annual operating costs. Use an available free pages.dev hostname with Cloudflare Pages, Workers and D1. Keep GitHub private and use Wrangler for local and authorized releases. Use distinct preview and production database bindings and secrets. No mandatory billing, paid services, automatic upgrades, purchased domain, containers, traditional servers or separate infrastructure services. Verify official limits before enabling each phase and provide a transparent free fallback when a provider becomes unsuitable.

Build static Astro public pages with strict TypeScript, Tailwind, Lucide and native HTML. Use React only for interactive islands. Forward API requests from a scoped Pages Function through a service binding to a non-public Hono Worker. Local Astro uses a loopback proxy. Use Zod for validated request boundaries and Drizzle with versioned SQLite migrations. Use pnpm with a committed lockfile, automated lint/format checks, Vitest, Playwright and Cloudflare-compatible local integration tests.

## Public site

- Routes include `/`, `/vehicle`, `/services`, `/routes`, `/routes/[slug]`, `/booking`, `/booking/success`, `/booking/track`, `/contact`, `/privacy`, `/terms`, `/cancellation-policy` and a custom 404.
- The homepage follows the structure of `references/website-design.png` using responsive components, real links and local image assets. Use navy, muted gold, off-white and forest accents, readable typography, natural travel images and restrained decoration. Preserve accessible mobile navigation, keyboard focus and clear error states.
- Include business branding and location, configured phone/WhatsApp, hero actions, four service groups, a custom-location quick booking form, popular trips, vehicle details, factual benefits, testimonials or a neutral empty state, FAQs and footer links to services, contact and policies.
- Support local sightseeing, outstation trips, airport/railway transfers and family/group travel. Provide dedicated route pages for Nainital, Bhimtal, Mukteshwar, Ranikhet, Kausani and Jim Corbett. Publish verified route claims only and source local photographs with attribution.
- Display owner-approved exterior/interior photos, verified model, registered seating and passenger capacity excluding the driver, air conditioning and luggage information. The owner approves all public reviews. Centralize contact data and keep unknown business values empty.
- Provide semantic titles, meta descriptions, canonical links, Open Graph, breadcrumb navigation, business structured data, sitemap and robots rules. Indexable pages require an authorized canonical origin. Keep booking, tracking, administrative and API responses out of indexing. Target WCAG 2.2 AA and strong Core Web Vitals using dimensions on optimized images, responsive sizes, below-fold lazy loading, reduced motion and minimal client JavaScript. Verify at 320, 375, 768, 1024 and 1440 px.

## Booking and availability

Collect name, mobile, optional email, custom pickup and destination, trip type, pickup date and time, estimated end or return date and time, passengers, optional requirements and privacy acknowledgement. Trip types are one-way, round trip, local sightseeing, airport transfer, railway transfer and custom tour. Reject past or invalid times, inverted intervals, over-capacity groups, malformed contact fields and oversized text. Interpret user input in Asia/Kolkata and store UTC timestamps. Transfer quick-booking values without placing personal data in URLs.

The database is authoritative. Verify preliminary availability, validate the complete request and atomically persist it with a history event and notification outbox record. Generate server-side public references and separate high-entropy credentials for scoped tracking. A reference alone grants no access. Show acknowledgement only after the commit.

Use the server-enforced lifecycle PENDING → QUOTED → CONFIRMED → IN_PROGRESS → COMPLETED. PENDING and QUOTED can move to REJECTED, CANCELLED or EXPIRED. CONFIRMED can also move to CANCELLED. Terminal states cannot reopen. Quotes use integer INR paise and preserve revisions, acceptance and expiry. Quote acceptance and owner-recorded offline payments leave the booking unreserved. Only explicit owner confirmation against the latest accepted, unexpired quote reserves a vehicle.

Compare intervals using one vehicle occupancy table and half-open ranges. Capture explicit repositioning time and the applied turnaround on each trip. The inherited turnaround defaults to 60 minutes. Require verified registered capacity excluding the driver before confirmation. Advisory availability uses the same policy. D1 triggers enforce overlaps and confirmation, status history and outbox writes share the reservation transaction. Scoped idempotency claims share the booking or confirmation batch.

## Owner interface

Provide these authorized routes:
`/admin/login`, `/admin`, `/admin/bookings`, `/admin/bookings/[id]`, `/admin/calendar`, `/admin/inquiries`, `/admin/vehicles`, `/admin/routes`, `/admin/services`, `/admin/testimonials`, `/admin/settings` and `/admin/notifications`.

Support request listing and date/status filters, trip detail and history, quotations, confirmation, rejection and cancellation, manual telephone/WhatsApp bookings, calendar blocks, vehicle and content management, testimonial approval, public contact settings, inquiry review, notification statuses and manual retries, and relevant administrative audit history. Deny access using server-validated owner sessions with least privilege. Protect HTML routes and their APIs.

## Data and notifications

Phase 2 includes business settings, vehicles, bookings, status history, quotations, unified reservations, owner accounts and sessions, an outbox, idempotency keys and an offline payment ledger. Services, routes and testimonials continue to use static content. Database-backed inquiries, content and general owner audit records are specified for later phases. Use versioned migrations and isolated synthetic test fixtures. Prepare retention, deletion and encrypted recovery procedures before handling live data. [Database architecture](docs/DATABASE_ARCHITECTURE.md)

Send the owner minimal notifications about new bookings and inquiries, quotation acceptance, cancellation requests and relevant status changes. Customers with an email address may receive acknowledgement, quotation, confirmation and cancellation notices. Use a dedicated Gmail account with either the original narrow-scope Gmail API integration or an owner-authorized Apps Script MailApp relay. Select one transport explicitly; authenticate relay requests with timestamped HMAC and a bounded delivery ledger. Keep credentials and tokens server-side. Cloudflare scheduled processing should drain a persistent D1 outbox with bounded retries, exponential backoff, deduplicated event creation, failure visibility and authorized manual retries. Account for ambiguous provider outcomes. An email failure leaves the booking intact and appears separately in the owner dashboard. Owner booking and package emails link directly to the configured website’s normal /admin sign-in/workspace page; no authentication data, customer details or booking identifiers are included in the URL. Keep credentials and customer details out of owner email URLs. Allow a clearly marked local-only delivery adapter for tests.

## API and verification

Use versioned JSON REST routes for `GET /api/v1/health`, `/api/v1/vehicles`, `/api/v1/services`, `/api/v1/routes` and POST endpoints for `/api/v1/availability/check`, `/api/v1/bookings`, `/api/v1/bookings/track`, and `/api/v1/inquiries`. Use `/api/v1/admin/*` for owner operations. Use request IDs, consistent error shapes, appropriate status codes, no-store for sensitive responses and reduced public projections. Apply the acceptance criteria in SECURITY_REQUIREMENTS.md.

Test validation and timezone edges, duration and capacity, availability, overlap and concurrent confirmations, idempotency and invalid transitions, authentication and authorization, CSRF, rate limiting, token privacy, outbox failure/retry, contact validation, keyboard navigation, accessible forms, responsive widths and production builds. Use dry runs and synthetic fixtures before any authorized release.

## Phase 2 checkpoint

The static site and in-tab trip draft continue to work. Booking, payment and reservation operations run internally. Public booking and inquiry writes return HTTP 503, and deployed owner paths return HTTP 403. The migration seeds policy defaults with public booking disabled and configuration unready. Owner accounts, fleet records and customer data are left for authorized entry.

## Booking additions follow-up

The published package catalog lists only owner-published packages within their visibility windows. Extra services or stops are requested after a booking is submitted, through the scoped private tracking link recovered by Find My Booking. Additions are bounded, idempotent, separate D1 records visible to the authenticated owner and the authorized booking link holder. Requests are accepted only for pending, quoted or confirmed bookings before pickup. The owner can respond or decline; the original price, itinerary, reservation interval and payment ledger are not mutated by this operation. Changes to actual travel arrangements must be independently agreed and handled through the existing reservation controls. The owner notification is retried on the existing scheduler without customer text or private tracking credentials.

### Fleet photo gallery and completed-trip feedback

The existing /vehicle route is the public fleet collection, with vertically stacked vehicle sections. Each vehicle has its own responsive coverflow of that vehicle’s ordered, non-clickable photographs; arrows, dots, swipe and keyboard navigation affect only its photos. The booking form links to it from its side panel. The main homepage retains its existing fleet section and links to the collection. Vehicle names and capacities come from the fleet roster; owners manage one ImageKit-backed album per vehicle in the separate Car photos tab. Below each carousel, display verified passenger capacity, driver-operated service, and owner-editable air conditioning and luggage specifications from the published vehicle album (migration 0017). Unknown specifications remain unspecified and show “Confirm with owner”. The published album description supplies additional public vehicle features, with no private notes. Only published photos of active, verified-capacity vehicles are shown publicly; no vehicle registration, driver identity or trip schedule belongs in the public gallery.

Customers with a valid private tracking link can submit one rating and review after completion and explicit publication consent. A review initially remains private until the owner publishes it. The public website displays only approved completed-trip ratings and review text, with a dismissible review notification. Do not create synthetic reviews or photos in live data. The existing completion notification provides the private link to leave a review; no extra review-reminder email is created.
