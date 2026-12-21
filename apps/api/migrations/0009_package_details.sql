ALTER TABLE tour_packages ADD COLUMN category TEXT NOT NULL DEFAULT 'POPULAR' CHECK(category IN ('POPULAR','SPECIAL','SEASONAL'));
--> statement-breakpoint
ALTER TABLE tour_packages ADD COLUMN image_paths TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE tour_packages ADD COLUMN itinerary TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE tour_packages ADD COLUMN inclusions TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE tour_packages ADD COLUMN exclusions TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE tour_packages ADD COLUMN before_you_go TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE tour_packages ADD COLUMN season_label TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE tour_packages ADD COLUMN visible_from INTEGER;
--> statement-breakpoint
ALTER TABLE tour_packages ADD COLUMN visible_until INTEGER;
--> statement-breakpoint
CREATE TABLE package_booking_details (
  booking_id TEXT PRIMARY KEY REFERENCES bookings(id),
  package_id TEXT NOT NULL REFERENCES tour_packages(id),
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  duration TEXT NOT NULL,
  itinerary TEXT NOT NULL,
  listed_price_paise INTEGER,
  customized INTEGER NOT NULL CHECK(customized IN (0,1))
);
--> statement-breakpoint
CREATE TRIGGER package_visibility_insert BEFORE INSERT ON tour_packages
WHEN NEW.visible_from IS NOT NULL AND NEW.visible_until IS NOT NULL AND NEW.visible_until <= NEW.visible_from
BEGIN SELECT RAISE(ABORT,'invalid package visibility'); END;
--> statement-breakpoint
CREATE TRIGGER package_visibility_update BEFORE UPDATE ON tour_packages
WHEN NEW.visible_from IS NOT NULL AND NEW.visible_until IS NOT NULL AND NEW.visible_until <= NEW.visible_from
BEGIN SELECT RAISE(ABORT,'invalid package visibility'); END;
--> statement-breakpoint
-- Owner-review drafts: keep existing packages and prices intact.
INSERT OR IGNORE INTO tour_packages(id,title,description,duration,category,image_paths,itinerary) VALUES
('catalog-nainital-bhimtal','Nainital – Bhimtal Sightseeing','Explore the lakes and sights of the Kumaon hills.','1 day','POPULAR','/images/nainital.webp'||char(10)||'/images/bhimtal.webp','Nainital Lake; Mall Road; Bhimtal; Sattal; Naukuchiatal'),
('catalog-kainchi-dham','Kainchi Dham Spiritual Tour','Visit the ashram and nearby temples.','1 day','POPULAR','','Kainchi Dham; Ghorakhal Temple; Nainital'),
('catalog-mukteshwar','Mukteshwar – Mountain Escape','Mountain scenery and temple visits, subject to access.','1 day','POPULAR','/images/mukteshwar.webp','Mukteshwar Temple; Chauli Ki Jali; Bhalugad Waterfall'),
('catalog-ranikhet-almora','Ranikhet – Almora Tour','Explore the hills and cultural sites.','2 days','POPULAR','/images/ranikhet.webp','Day 1: Ranikhet; Day 2: Almora and Kasar Devi'),
('catalog-jageshwar','Jageshwar Dham Spiritual Journey','Temple and local sightseeing itinerary.','2 days','POPULAR','','Jageshwar Dham; Almora; local sightseeing'),
('catalog-chopta','Chopta – Tungnath Adventure','Explore Himalayan landscapes subject to weather and road access.','3 days','POPULAR','','Chopta; Tungnath'),
('catalog-haridwar-rishikesh','Haridwar – Rishikesh','Temple visits, Ganga Aarti and sightseeing.','Custom duration','SPECIAL','','Haridwar; Rishikesh'),
('catalog-char-dham','Char Dham Yatra','Pilgrimage travel arrangements subject to seasonal access.','Custom duration','SPECIAL','','Owner-approved pilgrimage itinerary'),
('catalog-mussoorie','Mussoorie Tour','Hill station holidays and sightseeing.','Custom duration','SPECIAL','','Mussoorie sightseeing'),
('catalog-delhi','Delhi Outstation','Pickup and drop service.','Custom duration','SPECIAL','','Delhi pickup or drop');
--> statement-breakpoint
CREATE TABLE photography_outbox (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES photo_requests(id),
  event TEXT NOT NULL CHECK(event IN ('REQUESTED','CONFIRMED','COMPLETED','CANCELLED')),
  recipient_kind TEXT NOT NULL CHECK(recipient_kind IN ('OWNER','CUSTOMER')),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','PROCESSING','SENT','FAILED','DEAD_LETTER')),
  attempts INTEGER NOT NULL DEFAULT 0,
  due INTEGER NOT NULL DEFAULT(unixepoch()),
  UNIQUE(request_id,event,recipient_kind)
);
--> statement-breakpoint
CREATE INDEX photography_outbox_due ON photography_outbox(status,due);
--> statement-breakpoint
CREATE TRIGGER photography_requested AFTER INSERT ON photo_requests WHEN NEW.status='PENDING'
BEGIN
 INSERT INTO photography_outbox(id,request_id,event,recipient_kind) VALUES(lower(hex(randomblob(16))),NEW.id,'REQUESTED','OWNER'),(lower(hex(randomblob(16))),NEW.id,'REQUESTED','CUSTOMER');
END;
--> statement-breakpoint
CREATE TRIGGER photography_updated AFTER UPDATE OF status ON photo_requests
WHEN OLD.status<>NEW.status AND OLD.status<>'BLOCKED' AND NEW.status IN ('CONFIRMED','COMPLETED','CANCELLED')
BEGIN
 INSERT OR IGNORE INTO photography_outbox(id,request_id,event,recipient_kind) VALUES(lower(hex(randomblob(16))),NEW.id,NEW.status,'CUSTOMER');
END;
