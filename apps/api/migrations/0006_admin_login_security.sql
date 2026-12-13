CREATE TABLE IF NOT EXISTS admin_login_attempts (
    client_hash TEXT PRIMARY KEY NOT NULL,

    window_started_at INTEGER NOT NULL,

    attempts INTEGER NOT NULL DEFAULT 1,

    CHECK (
        length(client_hash) = 64
        AND client_hash NOT GLOB '*[^0-9a-f]*'
    ),

    CHECK (attempts >= 1),

    CHECK (window_started_at > 0)
);

CREATE INDEX IF NOT EXISTS
    admin_login_attempts_window_idx

ON admin_login_attempts (
    window_started_at
);