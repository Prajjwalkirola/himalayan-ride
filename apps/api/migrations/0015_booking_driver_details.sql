-- Existing vehicles retain their IDs; registration must be recorded by the owner.
CREATE TABLE drivers (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 2 AND 80 AND name=trim(name)),
  phone TEXT NOT NULL UNIQUE CHECK(length(phone) BETWEEN 9 AND 16 AND substr(phone,1,1)='+' AND substr(phone,2,1) BETWEEN '1' AND '9' AND substr(phone,2) NOT GLOB '*[^0-9]*'),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
--> statement-breakpoint
ALTER TABLE vehicles ADD COLUMN registration_number TEXT CHECK(registration_number IS NULL OR (length(registration_number) BETWEEN 5 AND 16 AND registration_number NOT GLOB '*[^A-Z0-9]*'));
--> statement-breakpoint
CREATE UNIQUE INDEX vehicle_registration_unique ON vehicles(registration_number) WHERE registration_number IS NOT NULL;
--> statement-breakpoint
ALTER TABLE vehicles ADD COLUMN preferred_driver_id TEXT REFERENCES drivers(id);
--> statement-breakpoint
CREATE TABLE booking_driver_details (
  booking_id TEXT PRIMARY KEY NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  driver_id TEXT NOT NULL REFERENCES drivers(id),
  driver_name TEXT NOT NULL,
  driver_phone TEXT NOT NULL,
  registration_number TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  notify_customer INTEGER NOT NULL DEFAULT 0 CHECK(notify_customer IN (0,1))
);
--> statement-breakpoint
CREATE INDEX booking_driver_lookup ON booking_driver_details(driver_id);
--> statement-breakpoint
CREATE TABLE driver_blocks (
  id TEXT PRIMARY KEY NOT NULL,
  driver_id TEXT NOT NULL REFERENCES drivers(id),
  start INTEGER NOT NULL, end INTEGER NOT NULL CHECK(end>start)
);
--> statement-breakpoint
CREATE INDEX driver_block_lookup ON driver_blocks(driver_id,start,end);
--> statement-breakpoint
CREATE VIEW driver_schedule AS
SELECT d.driver_id,r.booking_id,r.occupied_start AS start,r.service_end,r.occupied_end AS end,b.status AS booking_status,b.public_reference,r.vehicle_id
FROM booking_driver_details d JOIN vehicle_reservations r ON r.booking_id=d.booking_id
JOIN bookings b ON b.id=d.booking_id WHERE r.status='ACTIVE'
UNION ALL SELECT driver_id,NULL,start,end,end,'BLOCKED',NULL,NULL FROM driver_blocks;
--> statement-breakpoint
CREATE TRIGGER driver_assignment_insert_guard BEFORE INSERT ON booking_driver_details
BEGIN
 SELECT RAISE(ABORT,'HR_DRIVER_UNAVAILABLE') WHERE NOT EXISTS(
   SELECT 1 FROM drivers WHERE id=NEW.driver_id AND active=1 AND name=NEW.driver_name AND phone=NEW.driver_phone);
 SELECT RAISE(ABORT,'HR_REGISTRATION_REQUIRED') WHERE NOT EXISTS(
   SELECT 1 FROM bookings b JOIN vehicles v ON v.id=b.vehicle_id WHERE b.id=NEW.booking_id
   AND b.status IN ('CONFIRMED','IN_PROGRESS') AND v.registration_number=NEW.registration_number);
 SELECT RAISE(ABORT,'HR_DRIVER_CONFLICT') WHERE EXISTS(
   SELECT 1 FROM driver_schedule s JOIN vehicle_reservations r ON r.booking_id=NEW.booking_id AND r.status='ACTIVE'
   WHERE s.driver_id=NEW.driver_id AND (s.booking_id IS NULL OR s.booking_id<>NEW.booking_id)
   AND ((s.start<r.occupied_end AND s.end>r.occupied_start) OR (s.booking_status='IN_PROGRESS' AND s.service_end<=unixepoch())));
END;
--> statement-breakpoint
CREATE TRIGGER driver_assignment_update_guard BEFORE UPDATE ON booking_driver_details
BEGIN
 SELECT RAISE(ABORT,'HR_INVALID_INPUT') WHERE NEW.booking_id<>OLD.booking_id;
 SELECT RAISE(ABORT,'HR_DRIVER_UNAVAILABLE') WHERE NOT EXISTS(
   SELECT 1 FROM drivers WHERE id=NEW.driver_id AND active=1 AND name=NEW.driver_name AND phone=NEW.driver_phone);
 SELECT RAISE(ABORT,'HR_REGISTRATION_REQUIRED') WHERE NOT EXISTS(
   SELECT 1 FROM bookings b JOIN vehicles v ON v.id=b.vehicle_id WHERE b.id=NEW.booking_id
   AND b.status IN ('CONFIRMED','IN_PROGRESS') AND v.registration_number=NEW.registration_number);
 SELECT RAISE(ABORT,'HR_DRIVER_CONFLICT') WHERE EXISTS(
   SELECT 1 FROM driver_schedule s JOIN vehicle_reservations r ON r.booking_id=NEW.booking_id AND r.status='ACTIVE'
   WHERE s.driver_id=NEW.driver_id AND (s.booking_id IS NULL OR s.booking_id<>NEW.booking_id)
   AND ((s.start<r.occupied_end AND s.end>r.occupied_start) OR (s.booking_status='IN_PROGRESS' AND s.service_end<=unixepoch())));
END;
--> statement-breakpoint
CREATE TRIGGER driver_reservation_update_guard BEFORE UPDATE OF occupied_end,occupied_start ON vehicle_reservations
WHEN NEW.status='ACTIVE' AND (NEW.occupied_end>OLD.occupied_end OR NEW.occupied_start<OLD.occupied_start)
BEGIN
 SELECT RAISE(ABORT,'HR_DRIVER_CONFLICT') WHERE EXISTS(
   SELECT 1 FROM booking_driver_details d JOIN driver_schedule s ON s.driver_id=d.driver_id
   WHERE d.booking_id=NEW.booking_id AND (s.booking_id IS NULL OR s.booking_id<>NEW.booking_id)
   AND ((s.start<NEW.occupied_end AND s.end>NEW.occupied_start) OR (s.booking_status='IN_PROGRESS' AND s.service_end<=unixepoch())));
END;
--> statement-breakpoint
CREATE TRIGGER driver_start_guard BEFORE UPDATE OF status ON bookings
WHEN OLD.status='CONFIRMED' AND NEW.status='IN_PROGRESS'
BEGIN
 SELECT RAISE(ABORT,'HR_DRIVER_CONFLICT') WHERE EXISTS(
   SELECT 1 FROM booking_driver_details d JOIN driver_schedule s ON s.driver_id=d.driver_id
   WHERE d.booking_id=NEW.id AND (s.booking_id IS NULL OR s.booking_id<>NEW.id)
   AND (s.booking_status='IN_PROGRESS' OR (s.start<=NEW.updated_at AND s.end>NEW.updated_at)));
END;
--> statement-breakpoint
CREATE TRIGGER driver_block_guard BEFORE INSERT ON driver_blocks
BEGIN
 SELECT RAISE(ABORT,'HR_DRIVER_UNAVAILABLE') WHERE NOT EXISTS(SELECT 1 FROM drivers WHERE id=NEW.driver_id AND active=1);
 SELECT RAISE(ABORT,'HR_DRIVER_CONFLICT') WHERE EXISTS(
   SELECT 1 FROM driver_schedule s WHERE s.driver_id=NEW.driver_id
   AND ((s.start<NEW.end AND s.end>NEW.start) OR (s.booking_status='IN_PROGRESS' AND s.service_end<=unixepoch())));
END;
--> statement-breakpoint
CREATE TRIGGER driver_disable_guard BEFORE UPDATE OF active ON drivers
WHEN NEW.active=0 AND OLD.active=1
BEGIN
 SELECT RAISE(ABORT,'HR_DRIVER_CONFLICT') WHERE EXISTS(
   SELECT 1 FROM driver_schedule WHERE driver_id=OLD.id AND (end>unixepoch() OR booking_status='IN_PROGRESS'));
END;
--> statement-breakpoint
CREATE TRIGGER booking_driver_late_assignment AFTER INSERT ON booking_driver_details
WHEN NEW.notify_customer=1 AND EXISTS(SELECT 1 FROM bookings WHERE id=NEW.booking_id AND customer_email IS NOT NULL)
BEGIN
 INSERT INTO customer_outbox(id,booking_id,event) VALUES(lower(hex(randomblob(16))),NEW.booking_id,'Driver details updated');
END;
--> statement-breakpoint
CREATE TRIGGER booking_driver_changed AFTER UPDATE ON booking_driver_details
WHEN NEW.notify_customer=1 AND (NEW.driver_id<>OLD.driver_id OR NEW.driver_name<>OLD.driver_name OR NEW.driver_phone<>OLD.driver_phone OR NEW.registration_number<>OLD.registration_number)
AND EXISTS(SELECT 1 FROM bookings WHERE id=NEW.booking_id AND customer_email IS NOT NULL)
BEGIN
 INSERT INTO customer_outbox(id,booking_id,event) VALUES(lower(hex(randomblob(16))),NEW.booking_id,'Driver details updated');
END;
