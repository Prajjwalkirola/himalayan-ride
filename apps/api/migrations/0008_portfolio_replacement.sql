CREATE TABLE portfolio_replacements (
 id TEXT PRIMARY KEY,
 photo_id TEXT NOT NULL,
 old_file_id TEXT NOT NULL,
 asset_file_id TEXT,
 asset_path TEXT,
 size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 1048576),
 status TEXT NOT NULL CHECK(status IN ('UPLOADING','FAILED','CLEANUP')),
 created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
--> statement-breakpoint
CREATE UNIQUE INDEX portfolio_replacement_active ON portfolio_replacements(photo_id) WHERE status = 'UPLOADING';
--> statement-breakpoint
CREATE TRIGGER portfolio_replacement_quota BEFORE INSERT ON portfolio_replacements BEGIN
 SELECT CASE WHEN COALESCE((SELECT SUM(size_bytes) FROM portfolio_photos),0) + COALESCE((SELECT SUM(size_bytes) FROM portfolio_replacements),0) + NEW.size_bytes > 2000000000 THEN RAISE(ABORT,'PORTFOLIO_STORAGE_LIMIT') END;
END;
--> statement-breakpoint
DROP TRIGGER portfolio_storage_insert_guard;
--> statement-breakpoint
CREATE TRIGGER portfolio_storage_insert_guard BEFORE INSERT ON portfolio_photos BEGIN
 SELECT CASE WHEN COALESCE((SELECT SUM(size_bytes) FROM portfolio_photos),0) + COALESCE((SELECT SUM(size_bytes) FROM portfolio_replacements),0) + NEW.size_bytes > 2000000000 THEN RAISE(ABORT,'PORTFOLIO_STORAGE_LIMIT') END;
END;
--> statement-breakpoint
DROP TRIGGER portfolio_storage_update_guard;
--> statement-breakpoint
CREATE TRIGGER portfolio_storage_update_guard BEFORE UPDATE OF size_bytes ON portfolio_photos BEGIN
 SELECT CASE WHEN COALESCE((SELECT SUM(size_bytes) FROM portfolio_photos WHERE id <> OLD.id),0) + COALESCE((SELECT SUM(size_bytes) FROM portfolio_replacements),0) + NEW.size_bytes > 2000000000 THEN RAISE(ABORT,'PORTFOLIO_STORAGE_LIMIT') END;
END;
--> statement-breakpoint
DROP VIEW portfolio_storage_usage;
--> statement-breakpoint
CREATE VIEW portfolio_storage_usage AS SELECT COUNT(*) AS total_photos, COALESCE(SUM(size_bytes),0) + COALESCE((SELECT SUM(size_bytes) FROM portfolio_replacements),0) AS used_bytes, 2000000000 AS limit_bytes, 2000000000 - COALESCE(SUM(size_bytes),0) - COALESCE((SELECT SUM(size_bytes) FROM portfolio_replacements),0) AS remaining_bytes FROM portfolio_photos;
--> statement-breakpoint
CREATE TRIGGER portfolio_replacement_commit AFTER UPDATE OF imagekit_file_id ON portfolio_photos
WHEN NEW.imagekit_file_id <> OLD.imagekit_file_id
BEGIN
 UPDATE portfolio_replacements SET status='CLEANUP', asset_file_id=OLD.imagekit_file_id, asset_path=OLD.imagekit_path, size_bytes=OLD.size_bytes WHERE photo_id=NEW.id AND status='UPLOADING' AND old_file_id=OLD.imagekit_file_id AND asset_file_id=NEW.imagekit_file_id;
 SELECT CASE WHEN changes() <> 1 THEN RAISE(ABORT,'PORTFOLIO_REPLACEMENT_CONFLICT') END;
END;
