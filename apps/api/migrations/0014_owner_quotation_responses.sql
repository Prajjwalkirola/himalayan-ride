-- A separate owner-only outbox records future customer responses atomically.
-- Existing bookings and previously sent/dead-letter notifications stay unchanged.
CREATE TABLE owner_quotation_outbox (
  quote_id TEXT PRIMARY KEY NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  event TEXT NOT NULL CHECK(event IN ('ACCEPTED','DECLINED')),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','PROCESSING','SENT','FAILED','DEAD_LETTER')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
  due INTEGER NOT NULL DEFAULT (unixepoch()),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  error_category TEXT
);
--> statement-breakpoint
CREATE INDEX owner_quotation_outbox_due ON owner_quotation_outbox(status,due);
--> statement-breakpoint
CREATE TRIGGER owner_customer_quotation_response AFTER UPDATE OF status ON quotations
WHEN OLD.status='ISSUED' AND (
  (NEW.status='ACCEPTED' AND NEW.acceptance_kind='CUSTOMER') OR NEW.status='DECLINED'
)
BEGIN
  INSERT INTO owner_quotation_outbox(quote_id,booking_id,event) VALUES(NEW.id,NEW.booking_id,NEW.status);
END;
