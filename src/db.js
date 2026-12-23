const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions(expires_at);

CREATE TABLE IF NOT EXISTS media (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    title_auto INTEGER NOT NULL DEFAULT 0,
    description TEXT NOT NULL DEFAULT '',
    genre TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'movie' CHECK (kind IN ('movie', 'intro')),
    source_type TEXT NOT NULL CHECK (source_type IN ('upload', 'youtube')),
    source_url TEXT,
    original_name TEXT,
    source_path TEXT,
    playback_file TEXT,
    poster_file TEXT,
    duration_sec REAL,
    width INTEGER,
    height INTEGER,
    size_bytes INTEGER,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
    progress INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    cancel_requested INTEGER NOT NULL DEFAULT 0,
    remote_priority INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_status ON media(status);

CREATE TABLE IF NOT EXISTS ads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_id INTEGER NOT NULL UNIQUE REFERENCES media(id) ON DELETE CASCADE,
    emoji TEXT,
    nickname TEXT NOT NULL DEFAULT '',
    link_url TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ads_enabled_order ON ads(enabled, sort_order, id);

CREATE TABLE IF NOT EXISTS screenings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    starts_at INTEGER NOT NULL,
    auto_start INTEGER NOT NULL DEFAULT 1,
    title_override TEXT,
    genre_override TEXT,
    custom_poster_file TEXT,
    status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'playing', 'completed', 'cancelled', 'missed')),
    hidden_from_public INTEGER NOT NULL DEFAULT 0,
    queue_after_id INTEGER REFERENCES screenings(id) ON DELETE CASCADE,
    queue_position INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_screenings_start ON screenings(starts_at);

CREATE TABLE IF NOT EXISTS playback (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE RESTRICT,
    screening_id INTEGER REFERENCES screenings(id) ON DELETE SET NULL,
    intro_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
    ad_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
    ad_queue_json TEXT NOT NULL DEFAULT '[]',
    ad_index INTEGER NOT NULL DEFAULT 0,
    ad_total INTEGER NOT NULL DEFAULT 0,
    phase TEXT NOT NULL DEFAULT 'feature' CHECK (phase IN ('ad', 'intro', 'feature')),
    is_playing INTEGER NOT NULL DEFAULT 0,
    position_sec REAL NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    duration_sec REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS afisha_posters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    image_file TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nickname TEXT NOT NULL,
    author_emoji TEXT,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_chat_created ON chat_messages(created_at);

CREATE TABLE IF NOT EXISTS ip_mutes (
    ip TEXT PRIMARY KEY,
    reason TEXT NOT NULL,
    expires_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ip_mutes_expires ON ip_mutes(expires_at);

CREATE TABLE IF NOT EXISTS ip_bans (
    ip TEXT PRIMARY KEY,
    reason TEXT NOT NULL,
    expires_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ip_bans_expires ON ip_bans(expires_at);

CREATE TABLE IF NOT EXISTS encoders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    enabled INTEGER NOT NULL DEFAULT 1,
    revoked_at INTEGER,
    version TEXT,
    capabilities_json TEXT,
    last_seen_at INTEGER,
    current_job_id INTEGER,
    status TEXT NOT NULL DEFAULT 'idle',
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_encoders_last_seen ON encoders(last_seen_at);

CREATE TABLE IF NOT EXISTS encoder_pairing_codes (
    code_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS encode_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_id INTEGER NOT NULL UNIQUE REFERENCES media(id) ON DELETE CASCADE,
    state TEXT NOT NULL DEFAULT 'ready' CHECK (state IN ('ready', 'leased', 'uploaded')),
    owner_encoder_id INTEGER REFERENCES encoders(id) ON DELETE SET NULL,
    lease_token_hash TEXT,
    lease_expires_at INTEGER,
    progress INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    remote_blocked INTEGER NOT NULL DEFAULT 0,
    remote_priority INTEGER NOT NULL DEFAULT 0,
    source_path TEXT,
    source_size INTEGER,
    source_sha256 TEXT,
    output_size INTEGER,
    output_sha256 TEXT,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_encode_jobs_state_lease ON encode_jobs(state, lease_expires_at);
`;

function hasColumn(db, table, column) {
    return db.prepare(`PRAGMA table_info(${table})`).all().some((row) => row.name === column);
}

function migrate(db) {
    const tx = db.transaction(() => {
        if (!hasColumn(db, 'media', 'cancel_requested')) {
            db.exec('ALTER TABLE media ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0');
        }
        if (!hasColumn(db, 'media', 'remote_priority')) {
            db.exec('ALTER TABLE media ADD COLUMN remote_priority INTEGER NOT NULL DEFAULT 0');
        }
        if (!hasColumn(db, 'encode_jobs', 'remote_priority')) {
            db.exec('ALTER TABLE encode_jobs ADD COLUMN remote_priority INTEGER NOT NULL DEFAULT 0');
        }
        if (!hasColumn(db, 'screenings', 'hidden_from_public')) {
            db.exec('ALTER TABLE screenings ADD COLUMN hidden_from_public INTEGER NOT NULL DEFAULT 0');
        }
        if (!hasColumn(db, 'screenings', 'custom_poster_file')) {
            db.exec('ALTER TABLE screenings ADD COLUMN custom_poster_file TEXT');
        }
        if (!hasColumn(db, 'chat_messages', 'author_emoji')) {
            db.exec('ALTER TABLE chat_messages ADD COLUMN author_emoji TEXT');
        }
        if (!hasColumn(db, 'screenings', 'queue_after_id')) {
            db.exec('ALTER TABLE screenings ADD COLUMN queue_after_id INTEGER REFERENCES screenings(id) ON DELETE CASCADE');
        }
        if (!hasColumn(db, 'screenings', 'queue_position')) {
            db.exec('ALTER TABLE screenings ADD COLUMN queue_position INTEGER');
        }
        if (!hasColumn(db, 'media', 'kind')) {
            db.exec("ALTER TABLE media ADD COLUMN kind TEXT NOT NULL DEFAULT 'movie'");
        }
        if (!hasColumn(db, 'playback', 'phase')) {
            db.exec("ALTER TABLE playback ADD COLUMN phase TEXT NOT NULL DEFAULT 'feature'");
        }
        if (!hasColumn(db, 'playback', 'intro_media_id')) {
            db.exec('ALTER TABLE playback ADD COLUMN intro_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL');
        }
        if (!hasColumn(db, 'playback', 'ad_media_id')) {
            db.exec(`
                DROP TABLE IF EXISTS playback_new;
                CREATE TABLE playback_new (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE RESTRICT,
                    screening_id INTEGER REFERENCES screenings(id) ON DELETE SET NULL,
                    intro_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
                    ad_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
                    ad_queue_json TEXT NOT NULL DEFAULT '[]',
                    ad_index INTEGER NOT NULL DEFAULT 0,
                    ad_total INTEGER NOT NULL DEFAULT 0,
                    phase TEXT NOT NULL DEFAULT 'feature' CHECK (phase IN ('ad', 'intro', 'feature')),
                    is_playing INTEGER NOT NULL DEFAULT 0,
                    position_sec REAL NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL,
                    duration_sec REAL NOT NULL DEFAULT 0
                );
                INSERT INTO playback_new
                    (id, media_id, screening_id, intro_media_id, ad_media_id, ad_queue_json, ad_index, ad_total,
                     phase, is_playing, position_sec, updated_at, duration_sec)
                SELECT id, media_id, screening_id, intro_media_id, NULL, '[]', 0, 0,
                       CASE WHEN phase = 'intro' THEN 'intro' ELSE 'feature' END,
                       is_playing, position_sec, updated_at, duration_sec
                FROM playback;
                DROP TABLE playback;
                ALTER TABLE playback_new RENAME TO playback;
            `);
        }
        db.exec(
            'CREATE INDEX IF NOT EXISTS idx_screenings_queue_after ON screenings(queue_after_id);' +
                'CREATE INDEX IF NOT EXISTS idx_screenings_queue_position ON screenings(queue_position);'
        );
    });
    tx();
}

function openDb(dbPath, { readonly = false } = {}) {
    if (dbPath !== ':memory:') {
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    const db = new Database(dbPath, { readonly });
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    if (!readonly) {
        db.exec(SCHEMA);
        migrate(db);
    }
    return db;
}

module.exports = { openDb, SCHEMA, migrate };
