-- Add-on requests are separate from the confirmed itinerary, fare and occupancy.
CREATE TABLE booking_additions (
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  details TEXT NOT NULL CHECK(length(trim(details)) BETWEEN 3 AND 500),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','REVIEWED','DECLINED')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  owner_response TEXT CHECK(owner_response IS NULL OR length(trim(owner_response)) BETWEEN 3 AND 500),
  reviewed_at INTEGER,
  mail_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(mail_status IN ('PENDING','PROCESSING','SENT','FAILED','DEAD_LETTER')),
  mail_attempts INTEGER NOT NULL DEFAULT 0 CHECK(mail_attempts BETWEEN 0 AND 5),
  mail_due INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY(booking_id,id),
  CHECK((status='PENDING' AND owner_response IS NULL AND reviewed_at IS NULL)
     OR (status<>'PENDING' AND owner_response IS NOT NULL AND reviewed_at IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX booking_additions_review ON booking_additions(status,created_at);
--> statement-breakpoint
CREATE INDEX booking_additions_mail ON booking_additions(mail_status,mail_due);
