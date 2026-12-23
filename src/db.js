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
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_status ON media(status);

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
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_screenings_start ON screenings(starts_at);

CREATE TABLE IF NOT EXISTS playback (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE RESTRICT,
    screening_id INTEGER REFERENCES screenings(id) ON DELETE SET NULL,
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
`;

function hasColumn(db, table, column) {
    return db.prepare(`PRAGMA table_info(${table})`).all().some((row) => row.name === column);
}

function migrate(db) {
    const tx = db.transaction(() => {
        if (!hasColumn(db, 'media', 'cancel_requested')) {
            db.exec('ALTER TABLE media ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0');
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
