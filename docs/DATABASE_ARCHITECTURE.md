# Phase 2 database architecture

Use one Cloudflare D1 database per environment. Phase 2 provides internal domain operations. The Pages gateway and Hono routes retain the Phase 1 public behavior.

| Area             | Entities                                     | Relationship                                                             |
| ---------------- | -------------------------------------------- | ------------------------------------------------------------------------ |
| Policy and fleet | business_settings, vehicles                  | Singleton policy and optional per-vehicle turnaround override            |
| Booking          | bookings, booking_status_history, quotations | One booking has multiple versioned status events and quote revisions     |
| Occupancy        | vehicle_reservations                         | Each interval belongs to a vehicle, with an optional link to one booking |
| Authentication   | owner_accounts, admin_sessions               | Owner identities and hashed session token storage                        |
| Reliability      | idempotency_keys, notification_outbox        | Atomic operation claims and deduplicated booking events                  |
| Payments         | offline_payment_records                      | Owner-recorded receipts and adjustments associated with a booking        |

Keep services and routes in the existing static configuration. Phase 3 can add approved content records keyed by slug. Plan an inquiries table with required notice acknowledgement, contact fields, timestamps, state and retention cutoff. Plan an administrative audit table with actor, action, affected identifier, correlation ID and sanitized outcome. Booking status history records operational state changes in Phase 2.

## Reservation design

All occupancy uses half-open intervals. For two active rows on the same vehicle, a conflict exists when the existing start is less than the proposed end and the existing end is greater than the proposed start. SQLite triggers enforce that rule on inserts and updates, including reassignments and reactivations. Requested pickup and trip end remain on the booking. The reservation captures service end, owner-provided repositioning minutes, applied turnaround and effective end. The effective end is service end plus both durations. Maintenance and owner blocks use their explicit end. Passengers are allowed only on an active vehicle with verified capacity and ready business settings. The inherited turnaround is 60 minutes and the vehicle can override it.

A D1 batch claims an idempotency key and inserts the reservation. The insertion validates the quoted booking version, latest accepted unexpired quotation, active owner, verified vehicle capacity and current turnaround policy. The insert trigger updates the booking and checks that the update affected one row. The booking trigger records history and the confirmation outbox event. A failed statement rolls the entire batch back. An existing reservation or issued quote cannot be overwritten with SQLite replacement syntax.

Store UTC epoch seconds and integer INR paise. Civil input is interpreted in Asia/Kolkata. Unknown repositioning prevents confirmation, and zero minutes represents an explicit owner decision. A cancellation releases linked occupancy. Completion preserves the scheduled repositioning and turnaround until the stored end. Dispatch must extend the interval if a trip runs late. Linked reassignment and reopening require a new authorized workflow. Ordinary interval adjustments preserve the linked booking, approved trip bounds and turnaround snapshot.

## Booking and quotation lifecycle

| Current status                          | Allowed next statuses                   |
| --------------------------------------- | --------------------------------------- |
| PENDING                                 | QUOTED, REJECTED, CANCELLED, EXPIRED    |
| QUOTED                                  | CONFIRMED, REJECTED, CANCELLED, EXPIRED |
| CONFIRMED                               | IN_PROGRESS, CANCELLED                  |
| IN_PROGRESS                             | COMPLETED                               |
| COMPLETED, REJECTED, CANCELLED, EXPIRED | Terminal                                |

Quote issuance and booking status changes are explicit internal operations. Advancing a pending request requires the latest issued, unexpired quote. A revision is a new row and even a newer draft prevents confirmation against an older quote. Once issued, amounts and expiry are immutable. Acceptance records the customer action or an active owner's ID and reason. Offline ledger receipts and bounded refunds or reversals are owner records. Quote acceptance and payment recording leave occupancy untouched.

Operation keys are scoped to booking creation or confirmation. Identical retries return the first committed resource. Changed inputs conflict. Keys are hashed and expire after 24 hours. Expired keys are rejected while the record exists. The expiry index supports a future bounded cleanup policy. Keep idempotency replay reads on the primary when evaluating any future D1 replication configuration.

## Data classification and retention

| Classification                | Fields                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------- |
| Public business data          | Owner-approved display name, model, description and verified passenger capacity in the fleet projection |
| Private operational data      | Assigned vehicle, occupancy, policy, payment and quotation records                                      |
| Customer personal information | Names, phones, emails, exact itinerary locations and special requirements                               |
| Authentication material       | Owner credential hashes or external identity references, session and tracking digests                   |
| Internal audit data           | Booking history, actor IDs, sanitized reasons, scoped idempotency fingerprints and outbox status        |

At completion, cancellation, rejection or expiry, the booking stores the terminal timestamp and an eligibility cutoff using the current retention policy. The proposed default is 365 days. The scanner lists at most 100 eligible IDs per call. It leaves active bookings alone. No deletion job runs in Phase 2. Before live use, approve a cleanup migration that can remove contact fields while preserving the booking key and non-personal accounting and occupancy records. Scrub notes and exact addresses, close or remove stale outbox events, revoke related credentials and remove expired operation keys in bounded batches. Document any approved accounting hold. Track erased IDs securely for the lifetime of recoverable backups and reapply erasures to any isolated restore before returning it to service.

Outbox records reference their booking and use a deduplication key. The future sender will need a bounded claim lease, retry cap and backoff, plus a way to reconcile ambiguous provider results. A database outbox cannot guarantee exactly-once external email delivery.

## Migration and recovery

`0000_initial_foundation.sql` remains the Phase 1 baseline. `0001_reservation_foundation.sql` reconstructs the two existing tables before creating dependent foreign keys. It explicitly copies existing IDs, seat counts, model and timestamps, and preserves the previous operating flag as ACTIVE or INACTIVE. Unverified legacy seat counts stay unverified. It seeds only the default business policy. Drizzle's snapshot tracks the tables and indexes. SQL triggers live in the versioned migration and are checked against local workerd.

Check the source database and take a restorable backup before migration. For an isolated trial, run `pnpm --filter @himalayan/api exec wrangler d1 migrations apply DB --local --persist-to ../../.cache/reservation-migration-test`. Check row counts, `PRAGMA foreign_key_check`, and trigger presence. During a later authorized remote rollout, practice restoring an encrypted backup into an isolated database and validate it before switching traffic. A rejected migration should leave the original data available. For a committed migration with faulty application behavior, roll forward with a corrective migration or restore the verified backup. Keep remote deployment approvals separate from local tests. [D1 migration guide](https://developers.cloudflare.com/d1/reference/migrations/) · [D1 recovery](https://developers.cloudflare.com/d1/reference/time-travel/)

## Compatibility

D1 uses SQLite semantics, transactional batches and enforced foreign keys. The test suite exercises these mechanisms through Wrangler local workerd bindings. The migration keeps foreign keys enabled. [D1 batch API](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) · [D1 foreign keys](https://developers.cloudflare.com/d1/sql-api/foreign-keys/)

The partial occupancy index starts with vehicle and effective end. It filters out released records and lets SQLite skip completed time ranges for forward-looking searches. The start check remains a residual predicate. Dense future schedules can still increase examined rows. The service reads only selected policy and vehicle fields in one joined query, followed by a single indexed conflict query. Successful confirmation uses three preliminary reads and a two-statement batch, plus trigger reads and writes. The batch writes the key, reservation, booking version, status event and outbox event. These counts estimate operation costs before index maintenance, contention and retries. Status, quote revision, session token, retention, idempotency expiry and outbox indexes support bounded follow-up queries. Paginate future lists using indexed time and ID order. [D1 indexes](https://developers.cloudflare.com/d1/best-practices/use-indexes/)

The Free plan allows 500 MB per database, 50 D1 queries per Worker invocation and 10 ms Worker CPU per HTTP request. No subscription, background job or paid binding was added. Hosted contention, CPU and row usage remain to be measured before launch. Web Crypto supports PBKDF2, but support alone does not establish that password verification meets the CPU budget. Evaluate a vetted external identity flow and benchmark secure verification before selecting an authentication design. Cloudflare Access scope and the application session design remain open. [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) · [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Workers Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/)
