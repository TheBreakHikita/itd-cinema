const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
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
    source_type TEXT NOT NULL CHECK (source_type IN ('upload', 'youtube', 'vk', 'rutube', 'alloha', 'iframe')),
    source_url TEXT,
    source_meta_json TEXT NOT NULL DEFAULT '{}',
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
    media_id INTEGER REFERENCES media(id) ON DELETE CASCADE,
    starts_at INTEGER,
    auto_start INTEGER NOT NULL DEFAULT 1,
    title_override TEXT,
    genre_override TEXT,
    description_override TEXT,
    custom_poster_file TEXT,
    status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'playing', 'completed', 'cancelled', 'missed')),
    hidden_from_public INTEGER NOT NULL DEFAULT 0,
    queue_after_id INTEGER REFERENCES screenings(id) ON DELETE CASCADE,
    queue_position INTEGER,
    legacy_afisha_id INTEGER,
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
    intro_queue_json TEXT NOT NULL DEFAULT '[]',
    intro_index INTEGER NOT NULL DEFAULT 0,
    intro_total INTEGER NOT NULL DEFAULT 0,
    phase TEXT NOT NULL DEFAULT 'feature' CHECK (phase IN ('ad', 'intro', 'feature')),
    is_playing INTEGER NOT NULL DEFAULT 0,
    position_sec REAL NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    duration_sec REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pre_roll_state (
    key TEXT PRIMARY KEY,
    last_shown_at INTEGER NOT NULL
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
    author_ip TEXT,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_chat_created ON chat_messages(created_at);

CREATE TABLE IF NOT EXISTS visitors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT NOT NULL,
    nickname TEXT NOT NULL,
    emoji TEXT NOT NULL DEFAULT '',
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    last_user_agent TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_visitors_identity ON visitors(ip, nickname, emoji);
CREATE INDEX IF NOT EXISTS idx_visitors_last_seen ON visitors(last_seen_at);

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

function rebuildScreenings(db) {
    db.exec(`
        DROP TABLE IF EXISTS screenings_new;
        CREATE TABLE screenings_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            media_id INTEGER REFERENCES media(id) ON DELETE CASCADE,
            starts_at INTEGER,
            auto_start INTEGER NOT NULL DEFAULT 1,
            title_override TEXT,
            genre_override TEXT,
            description_override TEXT,
            custom_poster_file TEXT,
            status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'playing', 'completed', 'cancelled', 'missed')),
            hidden_from_public INTEGER NOT NULL DEFAULT 0,
            queue_after_id INTEGER REFERENCES screenings(id) ON DELETE CASCADE,
            queue_position INTEGER,
            legacy_afisha_id INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        INSERT INTO screenings_new
            (id, media_id, starts_at, auto_start, title_override, genre_override, description_override,
             custom_poster_file, status, hidden_from_public, queue_after_id, queue_position,
             legacy_afisha_id, created_at, updated_at)
        SELECT id, media_id, starts_at, auto_start, title_override, genre_override, description_override,
               custom_poster_file, status, hidden_from_public, queue_after_id, queue_position,
               legacy_afisha_id, created_at, updated_at
        FROM screenings;
        DROP TABLE screenings;
        ALTER TABLE screenings_new RENAME TO screenings;
    `);
}

function rebuildMedia(db) {
    db.exec(`
        DROP TABLE IF EXISTS media_new;
        CREATE TABLE media_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            title_auto INTEGER NOT NULL DEFAULT 0,
            description TEXT NOT NULL DEFAULT '',
            genre TEXT NOT NULL DEFAULT '',
            kind TEXT NOT NULL DEFAULT 'movie' CHECK (kind IN ('movie', 'intro')),
            source_type TEXT NOT NULL CHECK (source_type IN ('upload', 'youtube', 'vk', 'rutube', 'alloha', 'iframe')),
            source_url TEXT,
            source_meta_json TEXT NOT NULL DEFAULT '{}',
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
        INSERT INTO media_new
            (id, title, title_auto, description, genre, kind, source_type, source_url, source_meta_json,
             original_name, source_path, playback_file, poster_file, duration_sec, width, height, size_bytes,
             status, progress, error, cancel_requested, remote_priority, created_at, updated_at)
        SELECT id, title, title_auto, description, genre, kind, source_type, source_url, source_meta_json,
               original_name, source_path, playback_file, poster_file, duration_sec, width, height, size_bytes,
               status, progress, error, cancel_requested, remote_priority, created_at, updated_at
        FROM media;
        DROP TABLE media;
        ALTER TABLE media_new RENAME TO media;
        CREATE INDEX IF NOT EXISTS idx_media_status ON media(status);
        UPDATE sqlite_sequence
        SET seq = (SELECT COALESCE(MAX(id), 0) FROM media)
        WHERE name = 'media';
    `);
}

function migrateAfishaPosters(db, mediaDir) {
    const rows = db.prepare('SELECT * FROM afisha_posters ORDER BY id ASC').all();
    if (!rows.length) return;
    const exists = db.prepare('SELECT id FROM screenings WHERE legacy_afisha_id = ?');
    const insert = db.prepare(
        `INSERT INTO screenings
            (media_id, starts_at, auto_start, title_override, genre_override, description_override,
             custom_poster_file, status, hidden_from_public, queue_after_id, queue_position,
             legacy_afisha_id, created_at, updated_at)
         VALUES (NULL, NULL, 0, ?, NULL, ?, ?, 'scheduled', 0, NULL, NULL, ?, ?, ?)`
    );
    for (const row of rows) {
        if (exists.get(row.id)) continue;
        let posterFile = row.image_file || null;
        if (posterFile && mediaDir) {
            const source = path.resolve(mediaDir, String(posterFile));
            const allowedRoot = path.resolve(mediaDir, 'afisha') + path.sep;
            if (source.startsWith(allowedRoot) && fs.existsSync(source)) {
                const ext = path.extname(source).toLowerCase() || '.jpg';
                const relative = path.posix.join('afisha', 'screenings', `${crypto.randomUUID()}${ext}`);
                const target = path.join(mediaDir, relative);
                try {
                    fs.mkdirSync(path.dirname(target), { recursive: true });
                    fs.copyFileSync(source, target);
                    posterFile = relative;
                } catch {
                    posterFile = row.image_file || null;
                }
            }
        }
        const now = Date.now();
        insert.run(
            row.title || 'Афиша',
            row.description || '',
            posterFile,
            row.id,
            Number(row.created_at) || now,
            Number(row.updated_at) || now
        );
    }
}

function migrate(db, { mediaDir = null } = {}) {
    const pre = db.transaction(() => {
        if (!hasColumn(db, 'media', 'cancel_requested')) {
            db.exec('ALTER TABLE media ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0');
        }
        if (!hasColumn(db, 'media', 'remote_priority')) {
            db.exec('ALTER TABLE media ADD COLUMN remote_priority INTEGER NOT NULL DEFAULT 0');
        }
        if (!hasColumn(db, 'encode_jobs', 'remote_priority')) {
            db.exec('ALTER TABLE encode_jobs ADD COLUMN remote_priority INTEGER NOT NULL DEFAULT 0');
        }
        if (!hasColumn(db, 'screenings', 'auto_start')) {
            db.exec('ALTER TABLE screenings ADD COLUMN auto_start INTEGER NOT NULL DEFAULT 1');
        }
        if (!hasColumn(db, 'screenings', 'title_override')) {
            db.exec('ALTER TABLE screenings ADD COLUMN title_override TEXT');
        }
        if (!hasColumn(db, 'screenings', 'genre_override')) {
            db.exec('ALTER TABLE screenings ADD COLUMN genre_override TEXT');
        }
        if (!hasColumn(db, 'screenings', 'hidden_from_public')) {
            db.exec('ALTER TABLE screenings ADD COLUMN hidden_from_public INTEGER NOT NULL DEFAULT 0');
        }
        if (!hasColumn(db, 'screenings', 'custom_poster_file')) {
            db.exec('ALTER TABLE screenings ADD COLUMN custom_poster_file TEXT');
        }
        if (!hasColumn(db, 'screenings', 'description_override')) {
            db.exec('ALTER TABLE screenings ADD COLUMN description_override TEXT');
        }
        if (!hasColumn(db, 'screenings', 'legacy_afisha_id')) {
            db.exec('ALTER TABLE screenings ADD COLUMN legacy_afisha_id INTEGER');
        }
        if (!hasColumn(db, 'chat_messages', 'author_emoji')) {
            db.exec('ALTER TABLE chat_messages ADD COLUMN author_emoji TEXT');
        }
        if (!hasColumn(db, 'chat_messages', 'author_ip')) {
            db.exec('ALTER TABLE chat_messages ADD COLUMN author_ip TEXT');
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
        if (!hasColumn(db, 'media', 'source_meta_json')) {
            db.exec("ALTER TABLE media ADD COLUMN source_meta_json TEXT NOT NULL DEFAULT '{}'");
        }
        const mediaColumnDefaults = [
            ['title_auto', 'INTEGER NOT NULL DEFAULT 0'],
            ['description', "TEXT NOT NULL DEFAULT ''"],
            ['genre', "TEXT NOT NULL DEFAULT ''"],
            ['source_type', "TEXT NOT NULL DEFAULT 'upload'"],
            ['source_url', 'TEXT'],
            ['original_name', 'TEXT'],
            ['source_path', 'TEXT'],
            ['playback_file', 'TEXT'],
            ['poster_file', 'TEXT'],
            ['duration_sec', 'REAL'],
            ['width', 'INTEGER'],
            ['height', 'INTEGER'],
            ['size_bytes', 'INTEGER'],
            ['progress', 'INTEGER NOT NULL DEFAULT 0'],
            ['error', 'TEXT']
        ];
        for (const [column, definition] of mediaColumnDefaults) {
            if (!hasColumn(db, 'media', column)) {
                db.exec(`ALTER TABLE media ADD COLUMN ${column} ${definition}`);
            }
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
                    intro_queue_json TEXT NOT NULL DEFAULT '[]',
                    intro_index INTEGER NOT NULL DEFAULT 0,
                    intro_total INTEGER NOT NULL DEFAULT 0,
                    phase TEXT NOT NULL DEFAULT 'feature' CHECK (phase IN ('ad', 'intro', 'feature')),
                    is_playing INTEGER NOT NULL DEFAULT 0,
                    position_sec REAL NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL,
                    duration_sec REAL NOT NULL DEFAULT 0
                );
                INSERT INTO playback_new
                    (id, media_id, screening_id, intro_media_id, ad_media_id, ad_queue_json, ad_index, ad_total,
                     intro_queue_json, intro_index, intro_total, phase, is_playing, position_sec, updated_at,
                     duration_sec)
                SELECT id, media_id, screening_id, intro_media_id, NULL, '[]', 0, 0,
                       '[]', 0, 0,
                       CASE WHEN phase = 'intro' THEN 'intro' ELSE 'feature' END,
                       is_playing, position_sec, updated_at, duration_sec
                FROM playback;
                DROP TABLE playback;
                ALTER TABLE playback_new RENAME TO playback;
            `);
        }
        if (!hasColumn(db, 'playback', 'intro_queue_json')) {
            db.exec("ALTER TABLE playback ADD COLUMN intro_queue_json TEXT NOT NULL DEFAULT '[]'");
        }
        if (!hasColumn(db, 'playback', 'intro_index')) {
            db.exec('ALTER TABLE playback ADD COLUMN intro_index INTEGER NOT NULL DEFAULT 0');
        }
        if (!hasColumn(db, 'playback', 'intro_total')) {
            db.exec('ALTER TABLE playback ADD COLUMN intro_total INTEGER NOT NULL DEFAULT 0');
        }
    });
    pre();

    const mediaSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'media'").get();
    const needsMediaRebuild = Boolean(mediaSql && !String(mediaSql.sql || '').includes("'vk'"));
    if (needsMediaRebuild) {
        db.pragma('foreign_keys = OFF');
        try {
            const tx = db.transaction(() => rebuildMedia(db));
            tx();
        } finally {
            db.pragma('foreign_keys = ON');
        }
    }

    const screeningsInfo = db.prepare('PRAGMA table_info(screenings)').all();
    const needsScreeningsRebuild = screeningsInfo.some(
        (row) => (row.name === 'media_id' || row.name === 'starts_at') && Number(row.notnull) === 1
    );
    if (needsScreeningsRebuild) {
        db.pragma('foreign_keys = OFF');
        try {
            const tx = db.transaction(() => rebuildScreenings(db));
            tx();
        } finally {
            db.pragma('foreign_keys = ON');
        }
    }

    const post = db.transaction(() => {
        db.exec(
            'CREATE INDEX IF NOT EXISTS idx_screenings_queue_after ON screenings(queue_after_id);' +
                'CREATE INDEX IF NOT EXISTS idx_screenings_queue_position ON screenings(queue_position);' +
                'CREATE UNIQUE INDEX IF NOT EXISTS idx_screenings_legacy_afisha ON screenings(legacy_afisha_id) ' +
                'WHERE legacy_afisha_id IS NOT NULL;'
        );
        migrateAfishaPosters(db, mediaDir);
    });
    post();
}

function openDb(dbPath, { readonly = false, mediaDir = null } = {}) {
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
        const resolvedMediaDir =
            mediaDir || (dbPath === ':memory:' ? null : path.join(path.dirname(dbPath), 'media'));
        migrate(db, { mediaDir: resolvedMediaDir });
    }
    return db;
}

module.exports = { openDb, SCHEMA, migrate };
