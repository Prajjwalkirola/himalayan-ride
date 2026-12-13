CREATE TABLE portfolio_albums (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL
        CHECK(length(title) BETWEEN 1 AND 120),
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL CHECK(
        category IN (
            'WEDDING',
            'PRE_WEDDING',
            'EVENT',
            'VIDEOGRAPHY',
            'OTHER'
        )
    ),
    published INTEGER NOT NULL DEFAULT 0
        CHECK(published IN (0, 1)),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

--> statement-breakpoint

CREATE TABLE portfolio_photos (
    id TEXT PRIMARY KEY,

    album_id TEXT NOT NULL
        REFERENCES portfolio_albums(id)
        ON DELETE RESTRICT,

    imagekit_file_id TEXT UNIQUE,
    imagekit_path TEXT UNIQUE,

    title TEXT NOT NULL DEFAULT '',
    alt_text TEXT NOT NULL DEFAULT '',

    size_bytes INTEGER NOT NULL
        CHECK(size_bytes BETWEEN 1 AND 1048576),

    width INTEGER NOT NULL
        CHECK(width BETWEEN 1 AND 1920),

    height INTEGER NOT NULL
        CHECK(height BETWEEN 1 AND 1920),

    mime_type TEXT NOT NULL DEFAULT 'image/webp'
        CHECK(mime_type = 'image/webp'),

    published INTEGER NOT NULL DEFAULT 0
        CHECK(published IN (0, 1)),

    featured INTEGER NOT NULL DEFAULT 0
        CHECK(featured IN (0, 1)),

    status TEXT NOT NULL DEFAULT 'UPLOADING'
        CHECK(status IN (
            'UPLOADING',
            'READY',
            'DELETING',
            'FAILED'
        )),

    sort_order INTEGER NOT NULL DEFAULT 0,

    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()),

    CHECK(
        status <> 'READY'
        OR (
            imagekit_file_id IS NOT NULL
            AND imagekit_path IS NOT NULL
        )
    )
);

--> statement-breakpoint

CREATE INDEX portfolio_album_photos_idx
ON portfolio_photos(album_id, sort_order);

--> statement-breakpoint

CREATE INDEX portfolio_public_photos_idx
ON portfolio_photos(
    status, published, featured, sort_order
);

--> statement-breakpoint

CREATE TRIGGER portfolio_storage_insert_guard
BEFORE INSERT ON portfolio_photos
BEGIN
    SELECT CASE
        WHEN (
            COALESCE(
                (SELECT SUM(size_bytes)
                 FROM portfolio_photos), 0
            ) + NEW.size_bytes
        ) > 2000000000
        THEN RAISE(ABORT, 'PORTFOLIO_STORAGE_LIMIT')
    END;
END;

--> statement-breakpoint

CREATE TRIGGER portfolio_storage_update_guard
BEFORE UPDATE OF size_bytes ON portfolio_photos
BEGIN
    SELECT CASE
        WHEN (
            COALESCE(
                (SELECT SUM(size_bytes)
                 FROM portfolio_photos
                 WHERE id <> OLD.id), 0
            ) + NEW.size_bytes
        ) > 2000000000
        THEN RAISE(ABORT, 'PORTFOLIO_STORAGE_LIMIT')
    END;
END;

--> statement-breakpoint

CREATE VIEW portfolio_storage_usage AS
SELECT
    COUNT(*) AS total_photos,
    COALESCE(SUM(size_bytes), 0) AS used_bytes,
    2000000000 AS limit_bytes,
    2000000000 - COALESCE(SUM(size_bytes), 0)
        AS remaining_bytes
FROM portfolio_photos;