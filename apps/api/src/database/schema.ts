import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import {
  actorCategories,
  bookingStates,
  bookingTripTypes,
  capacityStates,
  defaultPolicy,
  maxIntervalMinutes,
  maxPaise,
  maxPassengers,
  maxRetentionDays,
  maxTimestamp,
  occupancyCategories,
  paymentKinds,
  paymentMethods,
  quotationStates,
  vehicleStates,
} from '@himalayan/validation/reservation';

const rule = (name: string, expression: string) =>
  check(name, sql.raw(expression));
const oneOf = (column: string, values: readonly string[]) =>
  `${column} IN (${values.map((value) => `'${value}'`).join(', ')})`;
const whole = (column: string, min: number, max: number) =>
  `typeof(${column}) = 'integer' AND ${column} BETWEEN ${min} AND ${max}`;
const nullable = (column: string, expression: string) =>
  `${column} IS NULL OR (${expression})`;
const time = (column: string) => whole(column, 0, maxTimestamp);
const times = (...columns: string[]) =>
  columns.map((column) => `(${nullable(column, time(column))})`).join(' AND ');
const bounded = (column: string, min: number, max: number) =>
  `length(trim(${column})) BETWEEN ${min} AND ${max}`;
const hash = (column: string) =>
  `length(${column}) = 64 AND ${column} NOT GLOB '*[^0-9a-f]*'`;
const utcNow = sql.raw('(unixepoch())');
const pk = () => text('id').primaryKey().notNull();
const created = () => integer('created_at').notNull().default(utcNow);
const updated = () => integer('updated_at').notNull().default(utcNow);
const minutes = (column: string) => whole(column, 0, maxIntervalMinutes);
const paise = (column: string) => whole(column, 0, maxPaise);
const linked = (column: string, lower: number, upper: number) =>
  nullable(column, bounded(column, lower, upper));
const directTrip = "category IN ('WEBSITE', 'PHONE', 'WHATSAPP')";

export const businessSettings = sqliteTable(
  'business_settings',
  {
    id: integer('id').primaryKey(),
    businessName: text('business_name')
      .notNull()
      .default(defaultPolicy.businessName),
    timezone: text('timezone').notNull().default(defaultPolicy.timezone),
    currency: text('currency').notNull().default(defaultPolicy.currency),
    defaultTurnaroundMinutes: integer('default_turnaround_minutes')
      .notNull()
      .default(defaultPolicy.defaultTurnaroundMinutes),
    retentionDays: integer('retention_days')
      .notNull()
      .default(defaultPolicy.retentionDays),
    bookingApproval: text('booking_approval')
      .notNull()
      .default(defaultPolicy.bookingApproval),
    pricingMode: text('pricing_mode')
      .notNull()
      .default(defaultPolicy.pricingMode),
    advancePaymentMode: text('advance_payment_mode')
      .notNull()
      .default(defaultPolicy.advancePaymentMode),
    publicBookingEnabled: integer('public_booking_enabled', { mode: 'boolean' })
      .notNull()
      .default(false),
    configurationReady: integer('configuration_ready', { mode: 'boolean' })
      .notNull()
      .default(false),
    createdAt: created(),
    updatedAt: updated(),
  },
  () => [
    rule('single_business', 'id = 1'),
    rule('business_name_length', bounded('business_name', 2, 120)),
    rule('business_timezone', "timezone = 'Asia/Kolkata'"),
    rule(
      'business_modes',
      "currency = 'INR' AND booking_approval = 'OWNER' AND pricing_mode = 'QUOTATION' AND advance_payment_mode = 'OFFLINE'",
    ),
    rule('default_turnaround_range', minutes('default_turnaround_minutes')),
    rule('retention_days_range', whole('retention_days', 1, maxRetentionDays)),
    rule(
      'business_flags',
      'public_booking_enabled IN (0, 1) AND configuration_ready IN (0, 1) AND public_booking_enabled <= configuration_ready',
    ),
    rule(
      'business_timestamps',
      times('created_at', 'updated_at') + ' AND updated_at >= created_at',
    ),
  ],
);

export const vehicles = sqliteTable(
  'vehicles',
  {
    id: pk(),
    displayName: text('display_name').notNull(),
    manufacturer: text('manufacturer'),
    model: text('model').notNull(),
    modelYear: integer('model_year'),
    registeredSeats: integer('registered_seats'),
    passengerCapacity: integer('passenger_capacity'),
    capacityStatus: text('capacity_status', { enum: capacityStates })
      .notNull()
      .default('UNKNOWN'),
    status: text('status', { enum: vehicleStates }).notNull().default('DRAFT'),
    turnaroundMinutes: integer('turnaround_minutes'),
    publicDescription: text('public_description'),
    createdAt: created(),
    updatedAt: updated(),
  },
  () => [
    rule(
      'vehicle_names',
      bounded('display_name', 2, 120) + ' AND ' + bounded('model', 2, 100),
    ),
    rule(
      'vehicle_metadata',
      `(${linked('manufacturer', 1, 100)}) AND (${linked('public_description', 1, 1000)}) AND (${nullable('model_year', whole('model_year', 1886, 9999))})`,
    ),
    rule('vehicle_status', oneOf('status', vehicleStates)),
    rule('vehicle_capacity_status', oneOf('capacity_status', capacityStates)),
    rule(
      'vehicle_capacity',
      `(capacity_status = 'UNKNOWN' AND registered_seats IS NULL AND passenger_capacity IS NULL)
    OR (capacity_status <> 'UNKNOWN' AND registered_seats IS NOT NULL AND passenger_capacity IS NOT NULL
      AND typeof(registered_seats) = 'integer' AND typeof(passenger_capacity) = 'integer'
      AND passenger_capacity >= 1 AND registered_seats > passenger_capacity
      AND (capacity_status <> 'VERIFIED' OR (manufacturer IS NOT NULL AND registered_seats = passenger_capacity + 1 AND passenger_capacity <= ${maxPassengers})))`,
    ),
    rule(
      'vehicle_turnaround',
      nullable('turnaround_minutes', minutes('turnaround_minutes')),
    ),
    rule(
      'vehicle_timestamps',
      times('created_at', 'updated_at') + ' AND updated_at >= created_at',
    ),
  ],
);

export const ownerAccounts = sqliteTable(
  'owner_accounts',
  {
    id: pk(),
    loginIdentifier: text('login_identifier').notNull().unique(),
    status: text('status', { enum: ['PENDING', 'ACTIVE', 'DISABLED'] })
      .notNull()
      .default('PENDING'),
    passwordHash: text('password_hash'),
    externalIdentity: text('external_identity').unique(),
    createdAt: created(),
    updatedAt: updated(),
  },
  () => [
    rule(
      'owner_login_normalization',
      bounded('login_identifier', 3, 254) +
        ' AND login_identifier = lower(trim(login_identifier))',
    ),
    rule('owner_account_status', "status IN ('PENDING', 'ACTIVE', 'DISABLED')"),
    rule(
      'owner_credential_choice',
      `(password_hash IS NULL OR external_identity IS NULL)
    AND (status <> 'ACTIVE' OR password_hash IS NOT NULL OR external_identity IS NOT NULL)
    AND (${linked('password_hash', 32, 512)}) AND (${linked('external_identity', 3, 320)})`,
    ),
    rule(
      'owner_timestamps',
      times('created_at', 'updated_at') + ' AND updated_at >= created_at',
    ),
  ],
);

export const adminSessions = sqliteTable(
  'admin_sessions',
  {
    id: pk(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => ownerAccounts.id),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: created(),
    expiresAt: integer('expires_at').notNull(),
    revokedAt: integer('revoked_at'),
    lastActivityAt: integer('last_activity_at'),
  },
  (t) => [
    index('admin_sessions_owner').on(t.ownerId),
    rule('session_digest', hash('token_hash')),
    rule(
      'session_times',
      times('created_at', 'expires_at', 'revoked_at', 'last_activity_at') +
        ' AND expires_at > created_at AND (revoked_at IS NULL OR revoked_at >= created_at) AND (last_activity_at IS NULL OR last_activity_at >= created_at)',
    ),
  ],
);

export const bookings = sqliteTable(
  'bookings',
  {
    id: pk(),
    publicReference: text('public_reference').notNull().unique(),
    vehicleId: text('vehicle_id').references(() => vehicles.id),
    customerName: text('customer_name').notNull(),
    customerPhone: text('customer_phone').notNull(),
    customerEmail: text('customer_email'),
    pickup: text('pickup').notNull(),
    destination: text('destination').notNull(),
    tripType: text('trip_type', { enum: bookingTripTypes }).notNull(),
    requestedStart: integer('requested_start').notNull(),
    requestedEnd: integer('requested_end').notNull(),
    passengers: integer('passengers').notNull(),
    specialRequirements: text('special_requirements'),
    status: text('status', { enum: bookingStates })
      .notNull()
      .default('PENDING'),
    privacyAcknowledgedAt: integer('privacy_acknowledged_at').notNull(),
    privacyPolicyVersion: text('privacy_policy_version').notNull(),
    trackingTokenHash: text('tracking_token_hash').unique(),
    trackingExpiresAt: integer('tracking_expires_at'),
    createdAt: created(),
    updatedAt: updated(),
    terminalAt: integer('terminal_at'),
    retentionEligibleAt: integer('retention_eligible_at'),
    version: integer('version').notNull().default(0),
    actorCategory: text('actor_category', { enum: actorCategories })
      .notNull()
      .default('SYSTEM'),
    actorId: text('actor_id').references(() => ownerAccounts.id),
    reason: text('reason'),
  },
  (t) => [
    index('bookings_status_requested').on(t.status, t.requestedStart, t.id),
    index('bookings_retention')
      .on(t.retentionEligibleAt, t.id)
      .where(sql.raw('terminal_at IS NOT NULL')),
    rule(
      'booking_enum_values',
      oneOf('status', bookingStates) +
        ' AND ' +
        oneOf('trip_type', bookingTripTypes),
    ),
    rule('booking_passengers', whole('passengers', 1, maxPassengers)),
    rule(
      'booking_text',
      [
        bounded('public_reference', 8, 80),
        bounded('customer_name', 2, 120),
        bounded('pickup', 2, 160),
        bounded('destination', 2, 160),
        bounded('privacy_policy_version', 1, 32),
        `(${linked('customer_email', 3, 254)})`,
        `(${linked('special_requirements', 1, 500)})`,
        `(${linked('reason', 1, 240)})`,
      ].join(' AND '),
    ),
    rule(
      'booking_phone',
      "length(customer_phone) BETWEEN 9 AND 16 AND substr(customer_phone, 1, 1) = '+' AND substr(customer_phone, 2, 1) BETWEEN '1' AND '9' AND substr(customer_phone, 2) NOT GLOB '*[^0-9]*'",
    ),
    rule(
      'booking_times',
      times(
        'requested_start',
        'requested_end',
        'privacy_acknowledged_at',
        'created_at',
        'updated_at',
        'terminal_at',
        'retention_eligible_at',
        'tracking_expires_at',
      ) +
        ' AND requested_end > requested_start AND updated_at >= created_at AND privacy_acknowledged_at <= created_at',
    ),
    rule(
      'booking_tracking_pair',
      `(tracking_token_hash IS NULL AND tracking_expires_at IS NULL) OR (tracking_token_hash IS NOT NULL AND tracking_expires_at > created_at AND tracking_expires_at IS NOT NULL AND (${hash('tracking_token_hash')}))`,
    ),
    rule(
      'booking_retention_state',
      `(status IN ('COMPLETED','REJECTED','CANCELLED','EXPIRED') AND terminal_at IS NOT NULL AND retention_eligible_at IS NOT NULL AND retention_eligible_at > terminal_at AND terminal_at <= updated_at)
    OR (status NOT IN ('COMPLETED','REJECTED','CANCELLED','EXPIRED') AND terminal_at IS NULL AND retention_eligible_at IS NULL)`,
    ),
    rule(
      'booking_vehicle_required',
      "status NOT IN ('CONFIRMED','IN_PROGRESS','COMPLETED') OR vehicle_id IS NOT NULL",
    ),
    rule('booking_version', whole('version', 0, maxPaise)),
    rule(
      'booking_actor',
      oneOf('actor_category', actorCategories) +
        " AND ((actor_category = 'OWNER' AND actor_id IS NOT NULL) OR (actor_category <> 'OWNER' AND actor_id IS NULL))",
    ),
  ],
);

export const bookingStatusHistory = sqliteTable(
  'booking_status_history',
  {
    bookingId: text('booking_id')
      .notNull()
      .references(() => bookings.id),
    version: integer('version').notNull(),
    previousStatus: text('previous_status', { enum: bookingStates }),
    newStatus: text('new_status', { enum: bookingStates }).notNull(),
    occurredAt: integer('occurred_at').notNull(),
    actorCategory: text('actor_category', { enum: actorCategories }).notNull(),
    actorId: text('actor_id').references(() => ownerAccounts.id),
    reason: text('reason'),
  },
  (t) => [
    primaryKey({ columns: [t.bookingId, t.version] }),
    rule(
      'history_states',
      `(${nullable('previous_status', oneOf('previous_status', bookingStates))}) AND ${oneOf('new_status', bookingStates)} AND ${oneOf('actor_category', actorCategories)}`,
    ),
    rule('history_time', time('occurred_at')),
  ],
);

export const quotations = sqliteTable(
  'quotations',
  {
    id: pk(),
    bookingId: text('booking_id')
      .notNull()
      .references(() => bookings.id),
    revision: integer('revision').notNull(),
    currency: text('currency').notNull().default('INR'),
    basePaise: integer('base_paise').notNull(),
    chargesPaise: integer('charges_paise').notNull(),
    discountPaise: integer('discount_paise').notNull(),
    totalPaise: integer('total_paise').notNull(),
    advancePaise: integer('advance_paise'),
    status: text('status', { enum: quotationStates })
      .notNull()
      .default('DRAFT'),
    expiresAt: integer('expires_at').notNull(),
    acceptedAt: integer('accepted_at'),
    acceptanceKind: text('acceptance_kind', { enum: ['OWNER', 'CUSTOMER'] }),
    acceptedBy: text('accepted_by').references(() => ownerAccounts.id),
    acceptanceReason: text('acceptance_reason'),
    createdAt: created(),
    supersededAt: integer('superseded_at'),
  },
  (t) => [
    uniqueIndex('quotation_booking_revision').on(t.bookingId, t.revision),
    rule(
      'quotation_state',
      oneOf('status', quotationStates) + " AND currency = 'INR'",
    ),
    rule('quotation_revision_number', whole('revision', 1, maxPaise)),
    rule(
      'quotation_money',
      ['base_paise', 'charges_paise', 'discount_paise', 'total_paise']
        .map(paise)
        .join(' AND ') +
        ` AND (${nullable('advance_paise', paise('advance_paise') + ' AND advance_paise <= total_paise')}) AND total_paise = base_paise + charges_paise - discount_paise`,
    ),
    rule(
      'quotation_times',
      times('created_at', 'expires_at', 'accepted_at', 'superseded_at') +
        " AND expires_at > created_at AND (accepted_at IS NULL OR accepted_at BETWEEN created_at AND expires_at - 1) AND (superseded_at IS NULL OR superseded_at >= coalesce(accepted_at, created_at)) AND ((status = 'SUPERSEDED') = (superseded_at IS NOT NULL))",
    ),
    rule(
      'quotation_acceptance',
      `(accepted_at IS NULL AND acceptance_kind IS NULL AND accepted_by IS NULL AND acceptance_reason IS NULL AND status <> 'ACCEPTED')
    OR (accepted_at IS NOT NULL AND status IN ('ACCEPTED','SUPERSEDED','EXPIRED') AND acceptance_kind IS NOT NULL
      AND ((acceptance_kind = 'CUSTOMER' AND accepted_by IS NULL AND acceptance_reason IS NULL)
        OR (acceptance_kind = 'OWNER' AND accepted_by IS NOT NULL AND acceptance_reason IS NOT NULL AND ${bounded('acceptance_reason', 1, 240)})))`,
    ),
  ],
);

export const vehicleReservations = sqliteTable(
  'vehicle_reservations',
  {
    id: pk(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehicles.id),
    bookingId: text('booking_id')
      .unique()
      .references(() => bookings.id),
    bookingVersion: integer('booking_version'),
    quotationId: text('quotation_id').references(() => quotations.id),
    category: text('category', { enum: occupancyCategories }).notNull(),
    status: text('status', { enum: ['ACTIVE', 'RELEASED'] })
      .notNull()
      .default('ACTIVE'),
    occupiedStart: integer('occupied_start').notNull(),
    serviceEnd: integer('service_end').notNull(),
    occupiedEnd: integer('occupied_end').notNull(),
    repositionMinutes: integer('reposition_minutes').notNull(),
    turnaroundMinutes: integer('turnaround_minutes').notNull(),
    passengers: integer('passengers'),
    ownerId: text('owner_id')
      .notNull()
      .references(() => ownerAccounts.id),
    createdAt: created(),
    releasedAt: integer('released_at'),
  },
  (t) => [
    index('vehicle_active_occupancy')
      .on(t.vehicleId, t.occupiedEnd, t.occupiedStart)
      .where(sql.raw("status = 'ACTIVE'")),
    rule(
      'reservation_modes',
      oneOf('category', occupancyCategories) +
        " AND status IN ('ACTIVE','RELEASED')",
    ),
    rule(
      'reservation_interval',
      times(
        'occupied_start',
        'service_end',
        'occupied_end',
        'created_at',
        'released_at',
      ) +
        ' AND service_end > occupied_start AND occupied_end = service_end + 60 * (reposition_minutes + turnaround_minutes)',
    ),
    rule(
      'reservation_duration_inputs',
      minutes('reposition_minutes') + ' AND ' + minutes('turnaround_minutes'),
    ),
    rule(
      'reservation_category_fields',
      `((${directTrip}) AND passengers IS NOT NULL AND ${whole('passengers', 1, maxPassengers)})
    OR (category IN ('MAINTENANCE','OWNER_BLOCK') AND passengers IS NULL AND reposition_minutes = 0 AND turnaround_minutes = 0 AND booking_id IS NULL)`,
    ),
    rule(
      'reservation_booking_link',
      `(booking_id IS NULL AND booking_version IS NULL AND quotation_id IS NULL AND category <> 'WEBSITE')
    OR (booking_id IS NOT NULL AND quotation_id IS NOT NULL AND ${whole('booking_version', 0, maxPaise)} AND (${directTrip}))`,
    ),
    rule(
      'reservation_release_state',
      "(status = 'ACTIVE' AND released_at IS NULL) OR (status = 'RELEASED' AND released_at IS NOT NULL AND released_at >= created_at)",
    ),
  ],
);

export const vehicleReservationEndHistory = sqliteTable(
  'vehicle_reservation_end_history',
  {
    id: integer('id').primaryKey(),
    reservationId: text('reservation_id')
      .notNull()
      .references(() => vehicleReservations.id),
    kind: text('kind', { enum: ['EXTENSION', 'COMPLETION'] }).notNull(),
    previousEnd: integer('previous_end').notNull(),
    newEnd: integer('new_end').notNull(),
    recordedAt: integer('recorded_at').notNull().default(utcNow),
  },
  (t) => [
    index('vehicle_reservation_end_history_lookup').on(
      t.reservationId,
      t.kind,
      t.id,
    ),
    check(
      'vehicle_reservation_end_kind',
      sql.raw("kind IN ('EXTENSION','COMPLETION')"),
    ),
    check(
      'vehicle_reservation_end_times',
      sql.raw(
        "typeof(previous_end)='integer' AND typeof(new_end)='integer' AND previous_end BETWEEN 0 AND 253402300799 AND new_end BETWEEN 0 AND 253402300799 AND new_end<>previous_end",
      ),
    ),
  ],
);

export const idempotencyKeys = sqliteTable(
  'idempotency_keys',
  {
    scope: text('scope', { enum: ['BOOKING', 'CONFIRMATION'] }).notNull(),
    keyHash: text('key_hash').notNull(),
    fingerprint: text('fingerprint').notNull(),
    resourceId: text('resource_id').notNull(),
    state: text('state', { enum: ['PROCESSING', 'COMPLETED'] })
      .notNull()
      .default('COMPLETED'),
    createdAt: created(),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.scope, t.keyHash] }),
    index('idempotency_expiry').on(t.expiresAt),
    rule(
      'idempotency_domain',
      "scope IN ('BOOKING','CONFIRMATION') AND state IN ('PROCESSING','COMPLETED')",
    ),
    rule(
      'idempotency_digests',
      hash('key_hash') + ' AND ' + hash('fingerprint'),
    ),
    rule(
      'idempotency_lifetime',
      times('created_at', 'expires_at') + ' AND expires_at > created_at',
    ),
  ],
);

export const notificationOutbox = sqliteTable(
  'notification_outbox',
  {
    id: pk(),
    eventType: text('event_type', {
      enum: ['BOOKING_REQUESTED', 'BOOKING_CONFIRMED'],
    }).notNull(),
    bookingId: text('booking_id')
      .notNull()
      .references(() => bookings.id),
    status: text('status', {
      enum: ['PENDING', 'PROCESSING', 'SENT', 'FAILED', 'DEAD_LETTER'],
    })
      .notNull()
      .default('PENDING'),
    dedupeKey: text('dedupe_key').notNull().unique(),
    attemptCount: integer('attempt_count').notNull().default(0),
    nextAttemptAt: integer('next_attempt_at').notNull().default(utcNow),
    lastAttemptAt: integer('last_attempt_at'),
    createdAt: created(),
    completedAt: integer('completed_at'),
    errorCategory: text('error_category', {
      enum: ['RATE_LIMIT', 'PROVIDER', 'NETWORK', 'CONFIGURATION', 'UNKNOWN'],
    }),
  },
  (t) => [
    index('outbox_due').on(t.status, t.nextAttemptAt, t.id),
    rule(
      'outbox_event',
      "event_type IN ('BOOKING_REQUESTED','BOOKING_CONFIRMED') AND status IN ('PENDING','PROCESSING','SENT','FAILED','DEAD_LETTER')",
    ),
    rule(
      'outbox_error_category',
      "error_category IS NULL OR error_category IN ('RATE_LIMIT','PROVIDER','NETWORK','CONFIGURATION','UNKNOWN')",
    ),
    rule(
      'outbox_times',
      times(
        'created_at',
        'next_attempt_at',
        'last_attempt_at',
        'completed_at',
      ) + ' AND next_attempt_at >= created_at',
    ),
    rule('outbox_attempts', whole('attempt_count', 0, 100)),
  ],
);

export const offlinePaymentRecords = sqliteTable(
  'offline_payment_records',
  {
    id: pk(),
    bookingId: text('booking_id')
      .notNull()
      .references(() => bookings.id),
    ownerId: text('owner_id')
      .notNull()
      .references(() => ownerAccounts.id),
    kind: text('kind', { enum: paymentKinds }).notNull(),
    originalReceiptId: text('original_receipt_id').references(
      (): import('drizzle-orm/sqlite-core').AnySQLiteColumn =>
        offlinePaymentRecords.id,
    ),
    amountPaise: integer('amount_paise').notNull(),
    currency: text('currency').notNull().default('INR'),
    method: text('method', { enum: paymentMethods }).notNull(),
    reference: text('reference'),
    recordedAt: integer('recorded_at').notNull().default(utcNow),
  },
  (t) => [
    index('offline_payments_booking').on(t.bookingId, t.recordedAt, t.id),
    index('offline_payments_receipt').on(t.originalReceiptId),
    rule(
      'offline_payment_method',
      oneOf('kind', paymentKinds) +
        ' AND ' +
        oneOf('method', paymentMethods) +
        " AND currency = 'INR'",
    ),
    rule('offline_payment_value', whole('amount_paise', 1, maxPaise)),
    rule(
      'offline_payment_parent',
      "(kind = 'RECEIPT' AND original_receipt_id IS NULL) OR (kind IN ('REFUND','REVERSAL') AND original_receipt_id IS NOT NULL)",
    ),
    rule(
      'offline_payment_metadata',
      time('recorded_at') + ` AND (${linked('reference', 1, 40)})`,
    ),
  ],
);
