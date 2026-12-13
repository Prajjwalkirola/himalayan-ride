-- Rebuild Phase 1 tables before creating foreign keys that depend on them.
-- Legacy vehicle counts are preserved as unverified. Existing settings timestamps are preserved.
CREATE TABLE `__new_business_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`business_name` text DEFAULT 'Himalayan Ride' NOT NULL,
	`timezone` text DEFAULT 'Asia/Kolkata' NOT NULL,
	`currency` text DEFAULT 'INR' NOT NULL,
	`default_turnaround_minutes` integer DEFAULT 60 NOT NULL,
	`retention_days` integer DEFAULT 365 NOT NULL,
	`booking_approval` text DEFAULT 'OWNER' NOT NULL,
	`pricing_mode` text DEFAULT 'QUOTATION' NOT NULL,
	`advance_payment_mode` text DEFAULT 'OFFLINE' NOT NULL,
	`public_booking_enabled` integer DEFAULT false NOT NULL,
	`configuration_ready` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT "single_business" CHECK(id = 1),
	CONSTRAINT "business_name_length" CHECK(length(trim(business_name)) BETWEEN 2 AND 120),
	CONSTRAINT "business_timezone" CHECK(timezone = 'Asia/Kolkata'),
	CONSTRAINT "business_modes" CHECK(currency = 'INR' AND booking_approval = 'OWNER' AND pricing_mode = 'QUOTATION' AND advance_payment_mode = 'OFFLINE'),
	CONSTRAINT "default_turnaround_range" CHECK(typeof(default_turnaround_minutes) = 'integer' AND default_turnaround_minutes BETWEEN 0 AND 10080),
	CONSTRAINT "retention_days_range" CHECK(typeof(retention_days) = 'integer' AND retention_days BETWEEN 1 AND 36500),
	CONSTRAINT "business_flags" CHECK(public_booking_enabled IN (0, 1) AND configuration_ready IN (0, 1) AND public_booking_enabled <= configuration_ready),
	CONSTRAINT "business_timestamps" CHECK((created_at IS NULL OR (typeof(created_at) = 'integer' AND created_at BETWEEN 0 AND 253402300799)) AND (updated_at IS NULL OR (typeof(updated_at) = 'integer' AND updated_at BETWEEN 0 AND 253402300799)) AND updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_business_settings` (id, timezone, created_at, updated_at)
SELECT id, timezone, updated_at, updated_at FROM business_settings;--> statement-breakpoint
DROP TABLE `business_settings`;--> statement-breakpoint
ALTER TABLE `__new_business_settings` RENAME TO `business_settings`;--> statement-breakpoint

CREATE TABLE `__new_vehicles` (
	`id` text PRIMARY KEY NOT NULL,
	`display_name` text NOT NULL,
	`manufacturer` text,
	`model` text NOT NULL,
	`model_year` integer,
	`registered_seats` integer,
	`passenger_capacity` integer,
	`capacity_status` text DEFAULT 'UNKNOWN' NOT NULL,
	`status` text DEFAULT 'DRAFT' NOT NULL,
	`turnaround_minutes` integer,
	`public_description` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT "vehicle_names" CHECK(length(trim(display_name)) BETWEEN 2 AND 120 AND length(trim(model)) BETWEEN 2 AND 100),
	CONSTRAINT "vehicle_metadata" CHECK((manufacturer IS NULL OR (length(trim(manufacturer)) BETWEEN 1 AND 100)) AND (public_description IS NULL OR (length(trim(public_description)) BETWEEN 1 AND 1000)) AND (model_year IS NULL OR (typeof(model_year) = 'integer' AND model_year BETWEEN 1886 AND 9999))),
	CONSTRAINT "vehicle_status" CHECK(status IN ('DRAFT', 'ACTIVE', 'INACTIVE', 'MAINTENANCE', 'RETIRED')),
	CONSTRAINT "vehicle_capacity_status" CHECK(capacity_status IN ('UNKNOWN', 'UNVERIFIED', 'VERIFIED')),
	CONSTRAINT "vehicle_capacity" CHECK((capacity_status = 'UNKNOWN' AND registered_seats IS NULL AND passenger_capacity IS NULL)
    OR (capacity_status <> 'UNKNOWN' AND registered_seats IS NOT NULL AND passenger_capacity IS NOT NULL
      AND typeof(registered_seats) = 'integer' AND typeof(passenger_capacity) = 'integer'
      AND passenger_capacity >= 1 AND registered_seats > passenger_capacity
      AND (capacity_status <> 'VERIFIED' OR (manufacturer IS NOT NULL AND registered_seats = passenger_capacity + 1 AND passenger_capacity <= 999)))),
	CONSTRAINT "vehicle_turnaround" CHECK(turnaround_minutes IS NULL OR (typeof(turnaround_minutes) = 'integer' AND turnaround_minutes BETWEEN 0 AND 10080)),
	CONSTRAINT "vehicle_timestamps" CHECK((created_at IS NULL OR (typeof(created_at) = 'integer' AND created_at BETWEEN 0 AND 253402300799)) AND (updated_at IS NULL OR (typeof(updated_at) = 'integer' AND updated_at BETWEEN 0 AND 253402300799)) AND updated_at >= created_at)
);
--> statement-breakpoint
INSERT INTO `__new_vehicles` (id, display_name, model, registered_seats, passenger_capacity, capacity_status, status, created_at, updated_at)
SELECT id, model, model, registered_seats, passenger_capacity, 'UNVERIFIED',
  CASE WHEN active = 1 THEN 'ACTIVE' ELSE 'INACTIVE' END, created_at, created_at
FROM vehicles;--> statement-breakpoint
DROP TABLE `vehicles`;--> statement-breakpoint
ALTER TABLE `__new_vehicles` RENAME TO `vehicles`;
--> statement-breakpoint
CREATE TABLE `admin_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`last_activity_at` integer,
	FOREIGN KEY (`owner_id`) REFERENCES `owner_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "session_digest" CHECK(length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "session_times" CHECK((created_at IS NULL OR (typeof(created_at) = 'integer' AND created_at BETWEEN 0 AND 253402300799)) AND (expires_at IS NULL OR (typeof(expires_at) = 'integer' AND expires_at BETWEEN 0 AND 253402300799)) AND (revoked_at IS NULL OR (typeof(revoked_at) = 'integer' AND revoked_at BETWEEN 0 AND 253402300799)) AND (last_activity_at IS NULL OR (typeof(last_activity_at) = 'integer' AND last_activity_at BETWEEN 0 AND 253402300799)) AND expires_at > created_at AND (revoked_at IS NULL OR revoked_at >= created_at) AND (last_activity_at IS NULL OR last_activity_at >= created_at))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `admin_sessions_token_hash_unique` ON `admin_sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `admin_sessions_owner` ON `admin_sessions` (`owner_id`);--> statement-breakpoint
CREATE TABLE `booking_status_history` (
	`booking_id` text NOT NULL,
	`version` integer NOT NULL,
	`previous_status` text,
	`new_status` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`actor_category` text NOT NULL,
	`actor_id` text,
	`reason` text,
	PRIMARY KEY(`booking_id`, `version`),
	FOREIGN KEY (`booking_id`) REFERENCES `bookings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_id`) REFERENCES `owner_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "history_states" CHECK((previous_status IS NULL OR (previous_status IN ('PENDING', 'QUOTED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED'))) AND new_status IN ('PENDING', 'QUOTED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED') AND actor_category IN ('SYSTEM', 'OWNER', 'CUSTOMER')),
	CONSTRAINT "history_time" CHECK(typeof(occurred_at) = 'integer' AND occurred_at BETWEEN 0 AND 253402300799)
);
--> statement-breakpoint
CREATE TABLE `bookings` (
	`id` text PRIMARY KEY NOT NULL,
	`public_reference` text NOT NULL,
	`vehicle_id` text,
	`customer_name` text NOT NULL,
	`customer_phone` text NOT NULL,
	`customer_email` text,
	`pickup` text NOT NULL,
	`destination` text NOT NULL,
	`trip_type` text NOT NULL,
	`requested_start` integer NOT NULL,
	`requested_end` integer NOT NULL,
	`passengers` integer NOT NULL,
	`special_requirements` text,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`privacy_acknowledged_at` integer NOT NULL,
	`privacy_policy_version` text NOT NULL,
	`tracking_token_hash` text,
	`tracking_expires_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	`terminal_at` integer,
	`retention_eligible_at` integer,
	`version` integer DEFAULT 0 NOT NULL,
	`actor_category` text DEFAULT 'SYSTEM' NOT NULL,
	`actor_id` text,
	`reason` text,
	FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_id`) REFERENCES `owner_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "booking_enum_values" CHECK(status IN ('PENDING', 'QUOTED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED') AND trip_type IN ('ONE_WAY', 'ROUND_TRIP', 'LOCAL_SIGHTSEEING', 'AIRPORT_TRANSFER', 'RAILWAY_TRANSFER', 'CUSTOM_TOUR')),
	CONSTRAINT "booking_passengers" CHECK(typeof(passengers) = 'integer' AND passengers BETWEEN 1 AND 999),
	CONSTRAINT "booking_text" CHECK(length(trim(public_reference)) BETWEEN 8 AND 80 AND length(trim(customer_name)) BETWEEN 2 AND 120 AND length(trim(pickup)) BETWEEN 2 AND 160 AND length(trim(destination)) BETWEEN 2 AND 160 AND length(trim(privacy_policy_version)) BETWEEN 1 AND 32 AND (customer_email IS NULL OR (length(trim(customer_email)) BETWEEN 3 AND 254)) AND (special_requirements IS NULL OR (length(trim(special_requirements)) BETWEEN 1 AND 500)) AND (reason IS NULL OR (length(trim(reason)) BETWEEN 1 AND 240))),
	CONSTRAINT "booking_phone" CHECK(length(customer_phone) BETWEEN 9 AND 16 AND substr(customer_phone, 1, 1) = '+' AND substr(customer_phone, 2, 1) BETWEEN '1' AND '9' AND substr(customer_phone, 2) NOT GLOB '*[^0-9]*'),
	CONSTRAINT "booking_times" CHECK((requested_start IS NULL OR (typeof(requested_start) = 'integer' AND requested_start BETWEEN 0 AND 253402300799)) AND (requested_end IS NULL OR (typeof(requested_end) = 'integer' AND requested_end BETWEEN 0 AND 253402300799)) AND (privacy_acknowledged_at IS NULL OR (typeof(privacy_acknowledged_at) = 'integer' AND privacy_acknowledged_at BETWEEN 0 AND 253402300799)) AND (created_at IS NULL OR (typeof(created_at) = 'integer' AND created_at BETWEEN 0 AND 253402300799)) AND (updated_at IS NULL OR (typeof(updated_at) = 'integer' AND updated_at BETWEEN 0 AND 253402300799)) AND (terminal_at IS NULL OR (typeof(terminal_at) = 'integer' AND terminal_at BETWEEN 0 AND 253402300799)) AND (retention_eligible_at IS NULL OR (typeof(retention_eligible_at) = 'integer' AND retention_eligible_at BETWEEN 0 AND 253402300799)) AND (tracking_expires_at IS NULL OR (typeof(tracking_expires_at) = 'integer' AND tracking_expires_at BETWEEN 0 AND 253402300799)) AND requested_end > requested_start AND updated_at >= created_at AND privacy_acknowledged_at <= created_at),
	CONSTRAINT "booking_tracking_pair" CHECK((tracking_token_hash IS NULL AND tracking_expires_at IS NULL) OR (tracking_token_hash IS NOT NULL AND tracking_expires_at > created_at AND tracking_expires_at IS NOT NULL AND (length(tracking_token_hash) = 64 AND tracking_token_hash NOT GLOB '*[^0-9a-f]*'))),
	CONSTRAINT "booking_retention_state" CHECK((status IN ('COMPLETED','REJECTED','CANCELLED','EXPIRED') AND terminal_at IS NOT NULL AND retention_eligible_at IS NOT NULL AND retention_eligible_at > terminal_at AND terminal_at <= updated_at)
    OR (status NOT IN ('COMPLETED','REJECTED','CANCELLED','EXPIRED') AND terminal_at IS NULL AND retention_eligible_at IS NULL)),
	CONSTRAINT "booking_vehicle_required" CHECK(status NOT IN ('CONFIRMED','IN_PROGRESS','COMPLETED') OR vehicle_id IS NOT NULL),
	CONSTRAINT "booking_version" CHECK(typeof(version) = 'integer' AND version BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "booking_actor" CHECK(actor_category IN ('SYSTEM', 'OWNER', 'CUSTOMER') AND ((actor_category = 'OWNER' AND actor_id IS NOT NULL) OR (actor_category <> 'OWNER' AND actor_id IS NULL)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bookings_public_reference_unique` ON `bookings` (`public_reference`);--> statement-breakpoint
CREATE UNIQUE INDEX `bookings_tracking_token_hash_unique` ON `bookings` (`tracking_token_hash`);--> statement-breakpoint
CREATE INDEX `bookings_status_requested` ON `bookings` (`status`,`requested_start`,`id`);--> statement-breakpoint
CREATE INDEX `bookings_retention` ON `bookings` (`retention_eligible_at`,`id`) WHERE terminal_at IS NOT NULL;--> statement-breakpoint
CREATE TABLE `idempotency_keys` (
	`scope` text NOT NULL,
	`key_hash` text NOT NULL,
	`fingerprint` text NOT NULL,
	`resource_id` text NOT NULL,
	`state` text DEFAULT 'COMPLETED' NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`expires_at` integer NOT NULL,
	PRIMARY KEY(`scope`, `key_hash`),
	CONSTRAINT "idempotency_domain" CHECK(scope IN ('BOOKING','CONFIRMATION') AND state IN ('PROCESSING','COMPLETED')),
	CONSTRAINT "idempotency_digests" CHECK(length(key_hash) = 64 AND key_hash NOT GLOB '*[^0-9a-f]*' AND length(fingerprint) = 64 AND fingerprint NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "idempotency_lifetime" CHECK((created_at IS NULL OR (typeof(created_at) = 'integer' AND created_at BETWEEN 0 AND 253402300799)) AND (expires_at IS NULL OR (typeof(expires_at) = 'integer' AND expires_at BETWEEN 0 AND 253402300799)) AND expires_at > created_at)
);
--> statement-breakpoint
CREATE INDEX `idempotency_expiry` ON `idempotency_keys` (`expires_at`);--> statement-breakpoint
CREATE TABLE `notification_outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`event_type` text NOT NULL,
	`booking_id` text NOT NULL,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`dedupe_key` text NOT NULL,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer DEFAULT (unixepoch()) NOT NULL,
	`last_attempt_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`completed_at` integer,
	`error_category` text,
	FOREIGN KEY (`booking_id`) REFERENCES `bookings`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "outbox_event" CHECK(event_type IN ('BOOKING_REQUESTED','BOOKING_CONFIRMED') AND status IN ('PENDING','PROCESSING','SENT','FAILED','DEAD_LETTER')),
	CONSTRAINT "outbox_error_category" CHECK(error_category IS NULL OR error_category IN ('RATE_LIMIT','PROVIDER','NETWORK','CONFIGURATION','UNKNOWN')),
	CONSTRAINT "outbox_times" CHECK((created_at IS NULL OR (typeof(created_at) = 'integer' AND created_at BETWEEN 0 AND 253402300799)) AND (next_attempt_at IS NULL OR (typeof(next_attempt_at) = 'integer' AND next_attempt_at BETWEEN 0 AND 253402300799)) AND (last_attempt_at IS NULL OR (typeof(last_attempt_at) = 'integer' AND last_attempt_at BETWEEN 0 AND 253402300799)) AND (completed_at IS NULL OR (typeof(completed_at) = 'integer' AND completed_at BETWEEN 0 AND 253402300799)) AND next_attempt_at >= created_at),
	CONSTRAINT "outbox_attempts" CHECK(typeof(attempt_count) = 'integer' AND attempt_count BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_outbox_dedupe_key_unique` ON `notification_outbox` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `outbox_due` ON `notification_outbox` (`status`,`next_attempt_at`,`id`);--> statement-breakpoint
CREATE TABLE `offline_payment_records` (
	`id` text PRIMARY KEY NOT NULL,
	`booking_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`kind` text NOT NULL,
	`original_receipt_id` text,
	`amount_paise` integer NOT NULL,
	`currency` text DEFAULT 'INR' NOT NULL,
	`method` text NOT NULL,
	`reference` text,
	`recorded_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`booking_id`) REFERENCES `bookings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_id`) REFERENCES `owner_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`original_receipt_id`) REFERENCES `offline_payment_records`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "offline_payment_method" CHECK(kind IN ('RECEIPT', 'REFUND', 'REVERSAL') AND method IN ('CASH', 'UPI', 'BANK_TRANSFER', 'OTHER') AND currency = 'INR'),
	CONSTRAINT "offline_payment_value" CHECK(typeof(amount_paise) = 'integer' AND amount_paise BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "offline_payment_parent" CHECK((kind = 'RECEIPT' AND original_receipt_id IS NULL) OR (kind IN ('REFUND','REVERSAL') AND original_receipt_id IS NOT NULL)),
	CONSTRAINT "offline_payment_metadata" CHECK(typeof(recorded_at) = 'integer' AND recorded_at BETWEEN 0 AND 253402300799 AND (reference IS NULL OR (length(trim(reference)) BETWEEN 1 AND 40)))
);
--> statement-breakpoint
CREATE INDEX `offline_payments_booking` ON `offline_payment_records` (`booking_id`,`recorded_at`,`id`);--> statement-breakpoint
CREATE INDEX `offline_payments_receipt` ON `offline_payment_records` (`original_receipt_id`);--> statement-breakpoint
CREATE TABLE `owner_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`login_identifier` text NOT NULL,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`password_hash` text,
	`external_identity` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT "owner_login_normalization" CHECK(length(trim(login_identifier)) BETWEEN 3 AND 254 AND login_identifier = lower(trim(login_identifier))),
	CONSTRAINT "owner_account_status" CHECK(status IN ('PENDING', 'ACTIVE', 'DISABLED')),
	CONSTRAINT "owner_credential_choice" CHECK((password_hash IS NULL OR external_identity IS NULL)
    AND (status <> 'ACTIVE' OR password_hash IS NOT NULL OR external_identity IS NOT NULL)
    AND (password_hash IS NULL OR (length(trim(password_hash)) BETWEEN 32 AND 512)) AND (external_identity IS NULL OR (length(trim(external_identity)) BETWEEN 3 AND 320))),
	CONSTRAINT "owner_timestamps" CHECK((created_at IS NULL OR (typeof(created_at) = 'integer' AND created_at BETWEEN 0 AND 253402300799)) AND (updated_at IS NULL OR (typeof(updated_at) = 'integer' AND updated_at BETWEEN 0 AND 253402300799)) AND updated_at >= created_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `owner_accounts_login_identifier_unique` ON `owner_accounts` (`login_identifier`);--> statement-breakpoint
CREATE UNIQUE INDEX `owner_accounts_external_identity_unique` ON `owner_accounts` (`external_identity`);--> statement-breakpoint
CREATE TABLE `quotations` (
	`id` text PRIMARY KEY NOT NULL,
	`booking_id` text NOT NULL,
	`revision` integer NOT NULL,
	`currency` text DEFAULT 'INR' NOT NULL,
	`base_paise` integer NOT NULL,
	`charges_paise` integer NOT NULL,
	`discount_paise` integer NOT NULL,
	`total_paise` integer NOT NULL,
	`advance_paise` integer,
	`status` text DEFAULT 'DRAFT' NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` integer,
	`acceptance_kind` text,
	`accepted_by` text,
	`acceptance_reason` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`superseded_at` integer,
	FOREIGN KEY (`booking_id`) REFERENCES `bookings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`accepted_by`) REFERENCES `owner_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "quotation_state" CHECK(status IN ('DRAFT', 'ISSUED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'SUPERSEDED') AND currency = 'INR'),
	CONSTRAINT "quotation_revision_number" CHECK(typeof(revision) = 'integer' AND revision BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "quotation_money" CHECK(typeof(base_paise) = 'integer' AND base_paise BETWEEN 0 AND 9007199254740991 AND typeof(charges_paise) = 'integer' AND charges_paise BETWEEN 0 AND 9007199254740991 AND typeof(discount_paise) = 'integer' AND discount_paise BETWEEN 0 AND 9007199254740991 AND typeof(total_paise) = 'integer' AND total_paise BETWEEN 0 AND 9007199254740991 AND (advance_paise IS NULL OR (typeof(advance_paise) = 'integer' AND advance_paise BETWEEN 0 AND 9007199254740991 AND advance_paise <= total_paise)) AND total_paise = base_paise + charges_paise - discount_paise),
	CONSTRAINT "quotation_times" CHECK((created_at IS NULL OR (typeof(created_at) = 'integer' AND created_at BETWEEN 0 AND 253402300799)) AND (expires_at IS NULL OR (typeof(expires_at) = 'integer' AND expires_at BETWEEN 0 AND 253402300799)) AND (accepted_at IS NULL OR (typeof(accepted_at) = 'integer' AND accepted_at BETWEEN 0 AND 253402300799)) AND (superseded_at IS NULL OR (typeof(superseded_at) = 'integer' AND superseded_at BETWEEN 0 AND 253402300799)) AND expires_at > created_at AND (accepted_at IS NULL OR accepted_at BETWEEN created_at AND expires_at - 1) AND (superseded_at IS NULL OR superseded_at >= coalesce(accepted_at, created_at)) AND ((status = 'SUPERSEDED') = (superseded_at IS NOT NULL))),
	CONSTRAINT "quotation_acceptance" CHECK((accepted_at IS NULL AND acceptance_kind IS NULL AND accepted_by IS NULL AND acceptance_reason IS NULL AND status <> 'ACCEPTED')
    OR (accepted_at IS NOT NULL AND status IN ('ACCEPTED','SUPERSEDED','EXPIRED') AND acceptance_kind IS NOT NULL
      AND ((acceptance_kind = 'CUSTOMER' AND accepted_by IS NULL AND acceptance_reason IS NULL)
        OR (acceptance_kind = 'OWNER' AND accepted_by IS NOT NULL AND acceptance_reason IS NOT NULL AND length(trim(acceptance_reason)) BETWEEN 1 AND 240))))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quotation_booking_revision` ON `quotations` (`booking_id`,`revision`);--> statement-breakpoint
CREATE TABLE `vehicle_reservations` (
	`id` text PRIMARY KEY NOT NULL,
	`vehicle_id` text NOT NULL,
	`booking_id` text,
	`booking_version` integer,
	`quotation_id` text,
	`category` text NOT NULL,
	`status` text DEFAULT 'ACTIVE' NOT NULL,
	`occupied_start` integer NOT NULL,
	`service_end` integer NOT NULL,
	`occupied_end` integer NOT NULL,
	`reposition_minutes` integer NOT NULL,
	`turnaround_minutes` integer NOT NULL,
	`passengers` integer,
	`owner_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`released_at` integer,
	FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`booking_id`) REFERENCES `bookings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`quotation_id`) REFERENCES `quotations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_id`) REFERENCES `owner_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "reservation_modes" CHECK(category IN ('WEBSITE', 'PHONE', 'WHATSAPP', 'MAINTENANCE', 'OWNER_BLOCK') AND status IN ('ACTIVE','RELEASED')),
	CONSTRAINT "reservation_interval" CHECK((occupied_start IS NULL OR (typeof(occupied_start) = 'integer' AND occupied_start BETWEEN 0 AND 253402300799)) AND (service_end IS NULL OR (typeof(service_end) = 'integer' AND service_end BETWEEN 0 AND 253402300799)) AND (occupied_end IS NULL OR (typeof(occupied_end) = 'integer' AND occupied_end BETWEEN 0 AND 253402300799)) AND (created_at IS NULL OR (typeof(created_at) = 'integer' AND created_at BETWEEN 0 AND 253402300799)) AND (released_at IS NULL OR (typeof(released_at) = 'integer' AND released_at BETWEEN 0 AND 253402300799)) AND service_end > occupied_start AND occupied_end = service_end + 60 * (reposition_minutes + turnaround_minutes)),
	CONSTRAINT "reservation_duration_inputs" CHECK(typeof(reposition_minutes) = 'integer' AND reposition_minutes BETWEEN 0 AND 10080 AND typeof(turnaround_minutes) = 'integer' AND turnaround_minutes BETWEEN 0 AND 10080),
	CONSTRAINT "reservation_category_fields" CHECK(((category IN ('WEBSITE', 'PHONE', 'WHATSAPP')) AND passengers IS NOT NULL AND typeof(passengers) = 'integer' AND passengers BETWEEN 1 AND 999)
    OR (category IN ('MAINTENANCE','OWNER_BLOCK') AND passengers IS NULL AND reposition_minutes = 0 AND turnaround_minutes = 0 AND booking_id IS NULL)),
	CONSTRAINT "reservation_booking_link" CHECK((booking_id IS NULL AND booking_version IS NULL AND quotation_id IS NULL AND category <> 'WEBSITE')
    OR (booking_id IS NOT NULL AND quotation_id IS NOT NULL AND typeof(booking_version) = 'integer' AND booking_version BETWEEN 0 AND 9007199254740991 AND (category IN ('WEBSITE', 'PHONE', 'WHATSAPP')))),
	CONSTRAINT "reservation_release_state" CHECK((status = 'ACTIVE' AND released_at IS NULL) OR (status = 'RELEASED' AND released_at IS NOT NULL AND released_at >= created_at))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `vehicle_reservations_booking_id_unique` ON `vehicle_reservations` (`booking_id`);--> statement-breakpoint
CREATE INDEX `vehicle_active_occupancy` ON `vehicle_reservations` (`vehicle_id`,`occupied_end`,`occupied_start`) WHERE status = 'ACTIVE';--> statement-breakpoint
INSERT INTO business_settings (id) VALUES (1) ON CONFLICT(id) DO NOTHING;
--> statement-breakpoint
CREATE TRIGGER booking_insert_guard BEFORE INSERT ON bookings
BEGIN
  SELECT RAISE(ABORT, 'HR_INVALID_BOOKING_TRANSITION')
  WHERE NEW.status <> 'PENDING' OR NEW.version <> 0 OR NEW.vehicle_id IS NOT NULL;
  SELECT RAISE(ABORT, 'HR_INVALID_OWNER')
  WHERE NEW.actor_category = 'OWNER' AND NOT EXISTS (
    SELECT 1 FROM owner_accounts WHERE id = NEW.actor_id AND status = 'ACTIVE'
  );
END;
--> statement-breakpoint
CREATE TRIGGER booking_insert_history AFTER INSERT ON bookings
BEGIN
  INSERT INTO booking_status_history (booking_id, version, previous_status, new_status, occurred_at, actor_category, actor_id, reason)
  VALUES (NEW.id, NEW.version, NULL, NEW.status, NEW.created_at, NEW.actor_category, NEW.actor_id, NEW.reason);
  INSERT INTO notification_outbox (id, event_type, booking_id, dedupe_key, next_attempt_at, created_at)
  VALUES (lower(hex(randomblob(16))), 'BOOKING_REQUESTED', NEW.id,
    'BOOKING_REQUESTED:' || NEW.id, NEW.created_at, NEW.created_at);
END;
--> statement-breakpoint
CREATE TRIGGER booking_update_guard BEFORE UPDATE ON bookings
BEGIN
  SELECT RAISE(ABORT, 'HR_CONCURRENCY_CONFLICT')
  WHERE NEW.version <> OLD.version + 1 OR NEW.updated_at < OLD.updated_at;
  SELECT RAISE(ABORT, 'HR_INVALID_BOOKING_TRANSITION')
  WHERE NEW.id <> OLD.id OR NEW.public_reference <> OLD.public_reference OR NEW.created_at <> OLD.created_at
    OR (NEW.vehicle_id IS NOT OLD.vehicle_id AND NEW.status <> 'CONFIRMED')
    OR (NEW.vehicle_id IS NOT OLD.vehicle_id AND OLD.status <> 'QUOTED')
    OR ((OLD.status <> 'PENDING' OR EXISTS (
      SELECT 1 FROM quotations WHERE booking_id = OLD.id AND status IN ('ISSUED','ACCEPTED')
    )) AND (
      NEW.requested_start <> OLD.requested_start OR NEW.requested_end <> OLD.requested_end
      OR NEW.passengers <> OLD.passengers OR NEW.trip_type <> OLD.trip_type
      OR NEW.pickup <> OLD.pickup OR NEW.destination <> OLD.destination
    ))
    OR (NEW.status = OLD.status AND (
      NEW.terminal_at IS NOT OLD.terminal_at OR NEW.retention_eligible_at IS NOT OLD.retention_eligible_at
      OR NEW.actor_category <> OLD.actor_category OR NEW.actor_id IS NOT OLD.actor_id OR NEW.reason IS NOT OLD.reason
    ))
    OR (NEW.status <> OLD.status AND NOT (
      (OLD.status = 'PENDING' AND NEW.status IN ('QUOTED','REJECTED','CANCELLED','EXPIRED'))
      OR (OLD.status = 'QUOTED' AND NEW.status IN ('CONFIRMED','REJECTED','CANCELLED','EXPIRED'))
      OR (OLD.status = 'CONFIRMED' AND NEW.status IN ('IN_PROGRESS','CANCELLED'))
      OR (OLD.status = 'IN_PROGRESS' AND NEW.status = 'COMPLETED')
    ));
  SELECT RAISE(ABORT, 'HR_INVALID_OWNER')
  WHERE NEW.status <> OLD.status AND (
    (NEW.status IN ('QUOTED','CONFIRMED','REJECTED','IN_PROGRESS','COMPLETED') AND NEW.actor_category <> 'OWNER')
    OR (NEW.actor_category = 'OWNER' AND NOT EXISTS (
      SELECT 1 FROM owner_accounts WHERE id = NEW.actor_id AND status = 'ACTIVE'
    ))
  );
  SELECT RAISE(ABORT, 'HR_INVALID_QUOTATION')
  WHERE OLD.status = 'PENDING' AND NEW.status = 'QUOTED' AND NOT EXISTS (
    SELECT 1 FROM quotations q
    WHERE q.booking_id = NEW.id AND q.status = 'ISSUED' AND q.expires_at > unixepoch()
      AND NOT EXISTS (SELECT 1 FROM quotations newer WHERE newer.booking_id = q.booking_id AND newer.revision > q.revision)
  );
  SELECT RAISE(ABORT, 'HR_CONFIRMATION_REQUIRES_RESERVATION')
  WHERE OLD.status = 'QUOTED' AND NEW.status = 'CONFIRMED' AND NOT EXISTS (
    SELECT 1 FROM vehicle_reservations r
    WHERE r.booking_id = NEW.id AND r.status = 'ACTIVE' AND r.vehicle_id = NEW.vehicle_id
      AND r.booking_version = OLD.version AND r.owner_id = NEW.actor_id
  );
  SELECT RAISE(ABORT, 'HR_INVALID_CONFIGURATION')
  WHERE NEW.status <> OLD.status AND NEW.status IN ('COMPLETED','REJECTED','CANCELLED','EXPIRED')
    AND (NEW.terminal_at IS NOT NEW.updated_at OR NEW.retention_eligible_at IS NOT (
      SELECT NEW.terminal_at + retention_days * 86400 FROM business_settings WHERE id = 1
    ));
END;
--> statement-breakpoint
CREATE TRIGGER booking_transition_history AFTER UPDATE OF status ON bookings
WHEN OLD.status <> NEW.status
BEGIN
  INSERT INTO booking_status_history (booking_id, version, previous_status, new_status, occurred_at, actor_category, actor_id, reason)
  VALUES (NEW.id, NEW.version, OLD.status, NEW.status, NEW.updated_at, NEW.actor_category, NEW.actor_id, NEW.reason);
  INSERT INTO notification_outbox (id, event_type, booking_id, dedupe_key, next_attempt_at, created_at)
  SELECT lower(hex(randomblob(16))), 'BOOKING_CONFIRMED', NEW.id,
    'BOOKING_CONFIRMED:' || NEW.id, NEW.updated_at, NEW.updated_at
  WHERE NEW.status = 'CONFIRMED';
  UPDATE vehicle_reservations SET status = 'RELEASED', released_at = NEW.updated_at
  WHERE booking_id = NEW.id AND status = 'ACTIVE' AND NEW.status = 'CANCELLED';
END;
--> statement-breakpoint
CREATE TRIGGER reservation_insert_overlap BEFORE INSERT ON vehicle_reservations
WHEN NEW.status = 'ACTIVE'
BEGIN
  SELECT RAISE(ABORT, 'HR_RESERVATION_CONFLICT') WHERE EXISTS (
    SELECT 1 FROM vehicle_reservations WHERE vehicle_id = NEW.vehicle_id AND status = 'ACTIVE'
      AND occupied_end > NEW.occupied_start AND occupied_start < NEW.occupied_end
  );
END;
--> statement-breakpoint
CREATE TRIGGER reservation_update_overlap BEFORE UPDATE ON vehicle_reservations
WHEN NEW.status = 'ACTIVE'
BEGIN
  SELECT RAISE(ABORT, 'HR_RESERVATION_CONFLICT') WHERE EXISTS (
    SELECT 1 FROM vehicle_reservations WHERE vehicle_id = NEW.vehicle_id AND status = 'ACTIVE' AND id <> OLD.id
      AND occupied_end > NEW.occupied_start AND occupied_start < NEW.occupied_end
  );
END;
--> statement-breakpoint
CREATE TRIGGER reservation_insert_guard BEFORE INSERT ON vehicle_reservations
BEGIN
  SELECT RAISE(ABORT, 'HR_INVALID_RESERVATION')
  WHERE NEW.status <> 'ACTIVE'
    OR EXISTS (SELECT 1 FROM vehicle_reservations WHERE id = NEW.id)
    OR (NEW.booking_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM vehicle_reservations WHERE booking_id = NEW.booking_id
    ));
  SELECT RAISE(ABORT, 'HR_INVALID_OWNER') WHERE NOT EXISTS (
    SELECT 1 FROM owner_accounts WHERE id = NEW.owner_id AND status = 'ACTIVE'
  );
  SELECT RAISE(ABORT, 'HR_INVALID_CONFIGURATION')
  WHERE NEW.category IN ('WEBSITE','PHONE','WHATSAPP') AND NOT EXISTS (
    SELECT 1 FROM vehicles v JOIN business_settings s ON s.id = 1
    WHERE v.id = NEW.vehicle_id AND v.status = 'ACTIVE' AND s.configuration_ready = 1
      AND NEW.turnaround_minutes = coalesce(v.turnaround_minutes, s.default_turnaround_minutes)
  );
  SELECT RAISE(ABORT, 'HR_CAPACITY_UNCONFIRMED')
  WHERE NEW.category IN ('WEBSITE','PHONE','WHATSAPP') AND NOT EXISTS (
    SELECT 1 FROM vehicles WHERE id = NEW.vehicle_id AND capacity_status = 'VERIFIED'
  );
  SELECT RAISE(ABORT, 'HR_CAPACITY_EXCEEDED')
  WHERE NEW.category IN ('WEBSITE','PHONE','WHATSAPP') AND EXISTS (
    SELECT 1 FROM vehicles WHERE id = NEW.vehicle_id AND passenger_capacity < NEW.passengers
  );
  SELECT RAISE(ABORT, 'HR_CONCURRENCY_CONFLICT') WHERE NEW.booking_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM bookings WHERE id = NEW.booking_id AND version = NEW.booking_version AND status = 'QUOTED'
  );
  SELECT RAISE(ABORT, 'HR_INVALID_RESERVATION') WHERE NEW.booking_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM bookings WHERE id = NEW.booking_id AND passengers = NEW.passengers
      AND requested_start >= NEW.occupied_start AND requested_end <= NEW.service_end
      AND updated_at <= NEW.created_at
  );
  SELECT RAISE(ABORT, 'HR_EXPIRED_QUOTATION') WHERE NEW.booking_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM quotations WHERE id = NEW.quotation_id AND expires_at <= unixepoch()
  );
  SELECT RAISE(ABORT, 'HR_INVALID_QUOTATION') WHERE NEW.booking_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM quotations q WHERE q.id = NEW.quotation_id AND q.booking_id = NEW.booking_id
      AND q.status = 'ACCEPTED' AND q.expires_at > unixepoch()
      AND NOT EXISTS (SELECT 1 FROM quotations newer WHERE newer.booking_id = q.booking_id AND newer.revision > q.revision)
  );
END;
--> statement-breakpoint
CREATE TRIGGER reservation_confirm_booking AFTER INSERT ON vehicle_reservations
WHEN NEW.booking_id IS NOT NULL
BEGIN
  UPDATE bookings SET status = 'CONFIRMED', vehicle_id = NEW.vehicle_id, version = version + 1,
    actor_category = 'OWNER', actor_id = NEW.owner_id, reason = NULL, updated_at = NEW.created_at
  WHERE id = NEW.booking_id AND version = NEW.booking_version AND status = 'QUOTED';
  SELECT RAISE(ABORT, 'HR_CONCURRENCY_CONFLICT') WHERE changes() <> 1;
END;
--> statement-breakpoint
CREATE TRIGGER reservation_update_guard BEFORE UPDATE ON vehicle_reservations
BEGIN
  SELECT RAISE(ABORT, 'HR_INVALID_RESERVATION')
  WHERE NEW.id <> OLD.id OR NEW.owner_id <> OLD.owner_id OR NEW.created_at <> OLD.created_at
    OR NEW.booking_id IS NOT OLD.booking_id OR NEW.quotation_id IS NOT OLD.quotation_id
    OR NEW.booking_version IS NOT OLD.booking_version OR NEW.category <> OLD.category
    OR (OLD.booking_id IS NOT NULL AND (
      NEW.vehicle_id <> OLD.vehicle_id OR NEW.passengers IS NOT OLD.passengers
      OR NEW.turnaround_minutes <> OLD.turnaround_minutes
      OR (OLD.status = 'RELEASED' AND NEW.status = 'ACTIVE')
      OR (NEW.status = 'RELEASED' AND OLD.status = 'ACTIVE' AND NOT EXISTS (
        SELECT 1 FROM bookings b WHERE b.id = OLD.booking_id
          AND (b.status = 'CANCELLED' OR (b.status = 'COMPLETED' AND NEW.released_at >= OLD.occupied_end AND unixepoch() >= OLD.occupied_end))
      ))
      OR (NEW.status = 'ACTIVE' AND NOT EXISTS (
        SELECT 1 FROM bookings b WHERE b.id = OLD.booking_id
          AND b.requested_start >= NEW.occupied_start AND b.requested_end <= NEW.service_end
          AND (b.status IN ('CONFIRMED','IN_PROGRESS') OR (
            b.status = 'COMPLETED' AND NEW.occupied_start = OLD.occupied_start AND NEW.service_end = OLD.service_end
              AND NEW.occupied_end = OLD.occupied_end AND NEW.reposition_minutes = OLD.reposition_minutes
          ))
      ))
    ));
  SELECT RAISE(ABORT, 'HR_INVALID_CONFIGURATION')
  WHERE NEW.status = 'ACTIVE' AND NEW.category IN ('WEBSITE','PHONE','WHATSAPP')
    AND (OLD.vehicle_id <> NEW.vehicle_id OR OLD.status <> 'ACTIVE' OR OLD.turnaround_minutes <> NEW.turnaround_minutes)
    AND NOT EXISTS (
      SELECT 1 FROM vehicles v JOIN business_settings s ON s.id = 1
      WHERE v.id = NEW.vehicle_id AND v.status = 'ACTIVE' AND s.configuration_ready = 1
        AND NEW.turnaround_minutes = coalesce(v.turnaround_minutes, s.default_turnaround_minutes)
    );
  SELECT RAISE(ABORT, 'HR_CAPACITY_UNCONFIRMED')
  WHERE NEW.status = 'ACTIVE' AND NEW.category IN ('WEBSITE','PHONE','WHATSAPP')
    AND (OLD.vehicle_id <> NEW.vehicle_id OR OLD.status <> 'ACTIVE' OR OLD.passengers IS NOT NEW.passengers
      OR OLD.occupied_start <> NEW.occupied_start OR OLD.occupied_end <> NEW.occupied_end)
    AND NOT EXISTS (
      SELECT 1 FROM vehicles WHERE id = NEW.vehicle_id AND capacity_status = 'VERIFIED' AND status = 'ACTIVE'
    );
  SELECT RAISE(ABORT, 'HR_CAPACITY_EXCEEDED')
  WHERE NEW.status = 'ACTIVE' AND NEW.category IN ('WEBSITE','PHONE','WHATSAPP')
    AND (OLD.vehicle_id <> NEW.vehicle_id OR OLD.status <> 'ACTIVE' OR OLD.passengers IS NOT NEW.passengers
      OR OLD.occupied_start <> NEW.occupied_start OR OLD.occupied_end <> NEW.occupied_end)
    AND EXISTS (SELECT 1 FROM vehicles WHERE id = NEW.vehicle_id AND passenger_capacity < NEW.passengers);
END;
--> statement-breakpoint
CREATE TRIGGER reservation_delete_guard BEFORE DELETE ON vehicle_reservations
WHEN OLD.booking_id IS NOT NULL OR OLD.status = 'ACTIVE'
BEGIN
  SELECT RAISE(ABORT, 'HR_INVALID_RESERVATION');
END;
--> statement-breakpoint
CREATE TRIGGER quotation_insert_guard BEFORE INSERT ON quotations
BEGIN
  SELECT RAISE(ABORT, 'HR_INVALID_QUOTATION')
  WHERE NEW.status <> 'DRAFT' OR EXISTS (SELECT 1 FROM quotations WHERE id = NEW.id) OR NOT EXISTS (
    SELECT 1 FROM bookings WHERE id = NEW.booking_id AND status IN ('PENDING','QUOTED')
  ) OR NEW.revision <> coalesce((SELECT max(revision) FROM quotations WHERE booking_id = NEW.booking_id), 0) + 1;
END;
--> statement-breakpoint
CREATE TRIGGER quotation_update_guard BEFORE UPDATE ON quotations
BEGIN
  SELECT RAISE(ABORT, 'HR_INVALID_QUOTATION') WHERE NEW.id <> OLD.id OR NEW.booking_id <> OLD.booking_id
    OR NEW.revision <> OLD.revision OR NEW.created_at <> OLD.created_at
    OR (OLD.status <> 'DRAFT' AND (NEW.base_paise <> OLD.base_paise
      OR NEW.charges_paise <> OLD.charges_paise OR NEW.discount_paise <> OLD.discount_paise
      OR NEW.total_paise <> OLD.total_paise OR NEW.advance_paise IS NOT OLD.advance_paise
      OR NEW.expires_at <> OLD.expires_at))
    OR (NOT (OLD.status = 'ISSUED' AND NEW.status = 'ACCEPTED') AND
      (NEW.accepted_at IS NOT OLD.accepted_at OR NEW.acceptance_kind IS NOT OLD.acceptance_kind
        OR NEW.accepted_by IS NOT OLD.accepted_by OR NEW.acceptance_reason IS NOT OLD.acceptance_reason))
    OR (NEW.status <> OLD.status AND NOT (
      (OLD.status = 'DRAFT' AND NEW.status IN ('ISSUED','SUPERSEDED'))
      OR (OLD.status = 'ISSUED' AND NEW.status IN ('ACCEPTED','DECLINED','EXPIRED','SUPERSEDED'))
      OR (OLD.status = 'ACCEPTED' AND NEW.status IN ('SUPERSEDED','EXPIRED'))
    ))
    OR (NEW.status <> OLD.status AND NOT EXISTS (
      SELECT 1 FROM bookings WHERE id = NEW.booking_id AND status IN ('PENDING','QUOTED')
    ))
    OR (NEW.status = 'SUPERSEDED' AND OLD.status <> 'SUPERSEDED' AND NOT EXISTS (
      SELECT 1 FROM quotations WHERE booking_id = NEW.booking_id AND revision > NEW.revision
    ))
    OR (NEW.status = 'SUPERSEDED' AND OLD.status = 'SUPERSEDED' AND NEW.superseded_at IS NOT OLD.superseded_at);
  SELECT RAISE(ABORT, 'HR_EXPIRED_QUOTATION') WHERE OLD.status <> NEW.status
    AND NEW.status IN ('ISSUED','ACCEPTED') AND NEW.expires_at <= unixepoch();
  SELECT RAISE(ABORT, 'HR_INVALID_QUOTATION') WHERE NEW.status <> OLD.status AND (
    (NEW.status IN ('ISSUED','ACCEPTED') AND EXISTS (
      SELECT 1 FROM quotations WHERE booking_id = NEW.booking_id AND revision > NEW.revision
    ))
    OR (NEW.status = 'EXPIRED' AND NEW.expires_at > unixepoch())
    OR (NEW.status = 'ACCEPTED' AND (
      NEW.accepted_at > unixepoch() OR NOT EXISTS (
        SELECT 1 FROM bookings WHERE id = NEW.booking_id AND status = 'QUOTED'
      )
    ))
  );
  SELECT RAISE(ABORT, 'HR_INVALID_OWNER')
  WHERE NEW.status = 'ACCEPTED' AND OLD.status = 'ISSUED' AND NEW.acceptance_kind = 'OWNER' AND NOT EXISTS (
    SELECT 1 FROM owner_accounts WHERE id = NEW.accepted_by AND status = 'ACTIVE'
  );
END;
--> statement-breakpoint
CREATE TRIGGER quotation_delete_guard BEFORE DELETE ON quotations
BEGIN
  SELECT RAISE(ABORT, 'HR_INVALID_QUOTATION');
END;
--> statement-breakpoint
CREATE TRIGGER offline_payment_guard BEFORE INSERT ON offline_payment_records
BEGIN
  SELECT RAISE(ABORT, 'HR_INVALID_OWNER') WHERE NOT EXISTS (
    SELECT 1 FROM owner_accounts WHERE id = NEW.owner_id AND status = 'ACTIVE'
  );
  SELECT RAISE(ABORT, 'HR_INVALID_PAYMENT') WHERE
    EXISTS (SELECT 1 FROM offline_payment_records WHERE id = NEW.id) OR
    (NEW.kind = 'RECEIPT' AND NEW.amount_paise > 9007199254740991 - (
      SELECT coalesce(sum(amount_paise), 0) FROM offline_payment_records WHERE booking_id = NEW.booking_id AND kind = 'RECEIPT'
    )) OR
    (NEW.kind <> 'RECEIPT' AND NOT EXISTS (
      SELECT 1 FROM offline_payment_records r WHERE r.id = NEW.original_receipt_id AND r.booking_id = NEW.booking_id
        AND r.kind = 'RECEIPT' AND r.method = NEW.method AND r.recorded_at <= NEW.recorded_at
        AND NEW.amount_paise <= r.amount_paise - (
          SELECT coalesce(sum(amount_paise), 0) FROM offline_payment_records WHERE original_receipt_id = r.id
        )
    ));
END;
--> statement-breakpoint
CREATE TRIGGER offline_payment_no_update BEFORE UPDATE ON offline_payment_records
BEGIN
  SELECT RAISE(ABORT, 'HR_INVALID_PAYMENT');
END;
--> statement-breakpoint
CREATE TRIGGER offline_payment_no_delete BEFORE DELETE ON offline_payment_records
BEGIN
  SELECT RAISE(ABORT, 'HR_INVALID_PAYMENT');
END;
