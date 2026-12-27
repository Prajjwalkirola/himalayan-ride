-- Reuse the existing private ImageKit-backed photo store; vehicle albums are separate from photography.
ALTER TABLE portfolio_albums ADD COLUMN vehicle_id TEXT REFERENCES vehicles(id);
--> statement-breakpoint
CREATE UNIQUE INDEX portfolio_vehicle_album ON portfolio_albums(vehicle_id) WHERE vehicle_id IS NOT NULL;
--> statement-breakpoint
CREATE TRIGGER portfolio_vehicle_album_insert BEFORE INSERT ON portfolio_albums
WHEN NEW.vehicle_id IS NOT NULL AND NEW.category<>'OTHER'
BEGIN SELECT RAISE(ABORT,'Invalid vehicle album'); END;
--> statement-breakpoint
CREATE TRIGGER portfolio_vehicle_album_update BEFORE UPDATE OF vehicle_id,category ON portfolio_albums
WHEN NEW.vehicle_id IS NOT OLD.vehicle_id OR (NEW.vehicle_id IS NOT NULL AND NEW.category<>'OTHER')
BEGIN SELECT RAISE(ABORT,'Vehicle album association is fixed'); END;
--> statement-breakpoint
CREATE TRIGGER portfolio_photo_scope_update BEFORE UPDATE OF album_id ON portfolio_photos
WHEN (SELECT vehicle_id FROM portfolio_albums WHERE id=NEW.album_id) IS NOT (SELECT vehicle_id FROM portfolio_albums WHERE id=OLD.album_id)
BEGIN SELECT RAISE(ABORT,'Cannot move a photograph to a different vehicle or photography portfolio'); END;
--> statement-breakpoint
-- NULL preserves the unknown submission dates of existing reviews.
ALTER TABLE customer_reviews ADD COLUMN submitted_at INTEGER;
--> statement-breakpoint
CREATE INDEX customer_reviews_public ON customer_reviews(published,submitted_at);
