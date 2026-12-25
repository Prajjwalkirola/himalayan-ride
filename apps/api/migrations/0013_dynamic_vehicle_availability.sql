-- Actual completion modifies only vehicle occupancy. Original booking dates/quotes remain unchanged.
-- Schedule history records the previously agreed return when it changes.
CREATE TABLE vehicle_reservation_end_history (
  id INTEGER PRIMARY KEY,
  reservation_id TEXT NOT NULL REFERENCES vehicle_reservations(id),
  kind TEXT NOT NULL CHECK(kind IN ('EXTENSION','COMPLETION')),
  previous_end INTEGER NOT NULL,
  new_end INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK(typeof(previous_end)='integer' AND typeof(new_end)='integer' AND previous_end BETWEEN 0 AND 253402300799 AND new_end BETWEEN 0 AND 253402300799 AND new_end<>previous_end)
);
--> statement-breakpoint
CREATE INDEX vehicle_reservation_end_history_lookup ON vehicle_reservation_end_history(reservation_id, kind, id);
--> statement-breakpoint
DROP TRIGGER reservation_update_guard;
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
          AND NEW.occupied_start = OLD.occupied_start
          AND NEW.reposition_minutes = OLD.reposition_minutes
          AND ((b.status IN ('CONFIRMED','IN_PROGRESS')
                AND NEW.service_end >= OLD.service_end
                AND NEW.service_end >= b.requested_end)
            OR (b.status = 'COMPLETED'
                AND (NEW.service_end = b.terminal_at OR NEW.service_end = OLD.service_end)))
          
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
    AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.id = OLD.booking_id AND b.status='COMPLETED')
    AND (OLD.vehicle_id <> NEW.vehicle_id OR OLD.status <> 'ACTIVE' OR OLD.passengers IS NOT NEW.passengers
      OR OLD.occupied_start <> NEW.occupied_start OR OLD.occupied_end <> NEW.occupied_end)
    AND NOT EXISTS (
      SELECT 1 FROM vehicles WHERE id = NEW.vehicle_id AND capacity_status = 'VERIFIED' AND status = 'ACTIVE'
    );
  SELECT RAISE(ABORT, 'HR_CAPACITY_EXCEEDED')
  WHERE NEW.status = 'ACTIVE' AND NEW.category IN ('WEBSITE','PHONE','WHATSAPP')
    AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.id = OLD.booking_id AND b.status='COMPLETED')
    AND (OLD.vehicle_id <> NEW.vehicle_id OR OLD.status <> 'ACTIVE' OR OLD.passengers IS NOT NEW.passengers
      OR OLD.occupied_start <> NEW.occupied_start OR OLD.occupied_end <> NEW.occupied_end)
    AND EXISTS (SELECT 1 FROM vehicles WHERE id = NEW.vehicle_id AND passenger_capacity < NEW.passengers);
END;
--> statement-breakpoint
-- Preserve SQL-level checks as well as the owner API's checks. The existing
-- overlap triggers continue to enforce all half-open intervals per vehicle.
CREATE TRIGGER booking_start_requires_available_vehicle BEFORE UPDATE OF status ON bookings
WHEN OLD.status='CONFIRMED' AND NEW.status='IN_PROGRESS'
BEGIN
  SELECT RAISE(ABORT, 'HR_INVALID_TIME_RANGE') WHERE NOT EXISTS (
    SELECT 1 FROM vehicle_reservations r
    WHERE r.booking_id=NEW.id AND r.status='ACTIVE'
      AND r.occupied_start<=NEW.updated_at AND NEW.updated_at<r.service_end
  );
  SELECT RAISE(ABORT, 'HR_RESERVATION_CONFLICT') WHERE EXISTS (
    SELECT 1 FROM vehicle_reservations r
    JOIN bookings b ON b.id=r.booking_id
    WHERE r.vehicle_id=NEW.vehicle_id AND r.status='ACTIVE'
      AND b.id<>NEW.id AND b.status='IN_PROGRESS'
  );
END;
--> statement-breakpoint
CREATE TRIGGER booking_completion_requires_active_reservation BEFORE UPDATE OF status ON bookings
WHEN OLD.status='IN_PROGRESS' AND NEW.status='COMPLETED'
BEGIN
  SELECT RAISE(ABORT, 'HR_INVALID_TIME_RANGE') WHERE NOT EXISTS (
    SELECT 1 FROM vehicle_reservations r
    WHERE r.booking_id=NEW.id AND r.status='ACTIVE'
      AND NEW.updated_at>r.occupied_start
      AND NEW.updated_at+60*(r.reposition_minutes+r.turnaround_minutes)<=253402300799
  );
END;
--> statement-breakpoint
CREATE TRIGGER booking_completion_adjust_occupancy AFTER UPDATE OF status ON bookings
WHEN OLD.status='IN_PROGRESS' AND NEW.status='COMPLETED'
BEGIN
  UPDATE vehicle_reservations
  SET service_end=NEW.terminal_at,
      occupied_end=NEW.terminal_at+60*(reposition_minutes+turnaround_minutes)
  WHERE booking_id=NEW.id AND status='ACTIVE';
  SELECT RAISE(ABORT, 'HR_INVALID_RESERVATION') WHERE changes()<>1;
END;
--> statement-breakpoint
CREATE TRIGGER reservation_end_history AFTER UPDATE OF service_end ON vehicle_reservations
WHEN OLD.service_end<>NEW.service_end AND OLD.booking_id IS NOT NULL
BEGIN
  INSERT INTO vehicle_reservation_end_history(reservation_id,kind,previous_end,new_end)
  SELECT NEW.id, CASE WHEN b.status='COMPLETED' THEN 'COMPLETION' ELSE 'EXTENSION' END,
    OLD.service_end,NEW.service_end FROM bookings b WHERE b.id=NEW.booking_id;
END;
--> statement-breakpoint
-- A trip that has not ended by its scheduled end has an unknown release time.
-- Reject new future occupancy on that vehicle until it is extended or completed.
CREATE TRIGGER reservation_insert_overdue_guard BEFORE INSERT ON vehicle_reservations
WHEN NEW.status='ACTIVE' AND NEW.occupied_end>unixepoch()
BEGIN
  SELECT RAISE(ABORT,'HR_RESERVATION_CONFLICT') WHERE EXISTS (
    SELECT 1 FROM vehicle_reservations r JOIN bookings b ON b.id=r.booking_id
    WHERE r.vehicle_id=NEW.vehicle_id AND r.status='ACTIVE' AND b.status='IN_PROGRESS'
      AND r.service_end<=unixepoch()
  );
END;
--> statement-breakpoint
CREATE TRIGGER reservation_update_overdue_guard BEFORE UPDATE ON vehicle_reservations
WHEN NEW.status='ACTIVE' AND NEW.occupied_end>unixepoch()
  AND (OLD.status<>'ACTIVE' OR NEW.vehicle_id<>OLD.vehicle_id OR NEW.occupied_start<OLD.occupied_start OR NEW.occupied_end>OLD.occupied_end)
BEGIN
  SELECT RAISE(ABORT,'HR_RESERVATION_CONFLICT') WHERE EXISTS (
    SELECT 1 FROM vehicle_reservations r JOIN bookings b ON b.id=r.booking_id
    WHERE r.id<>OLD.id AND r.vehicle_id=NEW.vehicle_id AND r.status='ACTIVE'
      AND b.status='IN_PROGRESS' AND r.service_end<=unixepoch()
  );
END;
--> statement-breakpoint
-- Correct only unambiguous legacy early completions; never extend historical
-- intervals or touch cancelled bookings/quotes/payments during migration.
UPDATE vehicle_reservations
SET service_end=(SELECT terminal_at FROM bookings WHERE id=booking_id),
    occupied_end=(SELECT terminal_at FROM bookings WHERE id=booking_id)+60*(reposition_minutes+turnaround_minutes)
WHERE status='ACTIVE' AND EXISTS (
  SELECT 1 FROM bookings b WHERE b.id=vehicle_reservations.booking_id
    AND b.status='COMPLETED' AND b.terminal_at>vehicle_reservations.occupied_start
    AND b.terminal_at<vehicle_reservations.service_end
);
--> statement-breakpoint
CREATE VIEW vehicle_schedule AS
SELECT r.id,r.vehicle_id,r.booking_id,r.category,r.status AS reservation_status,
  r.occupied_start,r.service_end,r.occupied_end,r.turnaround_minutes,r.reposition_minutes,
  b.status AS booking_status,b.public_reference,b.requested_end AS original_end,
  COALESCE((SELECT h.previous_end FROM vehicle_reservation_end_history h
    WHERE h.reservation_id=r.id AND h.kind='COMPLETION' ORDER BY h.id DESC LIMIT 1),r.service_end) AS scheduled_end,
  CASE WHEN b.status='COMPLETED' THEN b.terminal_at ELSE NULL END AS actual_completion
FROM vehicle_reservations r LEFT JOIN bookings b ON b.id=r.booking_id;
