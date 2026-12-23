const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_POSTER_IMAGE_BYTES = 5 * 1024 * 1024;

function detectImageType(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
        return { ext: 'jpg', mime: 'image/jpeg' };
    }
    if (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
    ) {
        return { ext: 'png', mime: 'image/png' };
    }
    if (
        buffer.length >= 12 &&
        buffer.toString('ascii', 0, 4) === 'RIFF' &&
        buffer.toString('ascii', 8, 12) === 'WEBP'
    ) {
        return { ext: 'webp', mime: 'image/webp' };
    }
    return null;
}

function createAfishaService({ db, config, HttpError, mediaBase = '' }) {
    const base = String(mediaBase || '').replace(/\/+$/, '');
    const rootDir = path.join(config.mediaDir, 'afisha');
    const folders = {
        posters: path.join(rootDir, 'posters'),
        screenings: path.join(rootDir, 'screenings')
    };
    let lastTimestamp = 0;

    function nextTimestamp() {
        const now = Date.now();
        lastTimestamp = now > lastTimestamp ? now : lastTimestamp + 1;
        return lastTimestamp;
    }

    function imageUrl(file, version) {
        if (!file) return null;
        return `${base}/media/${String(file).split(path.sep).join('/')}?v=${version || 0}`;
    }

    function resolveImagePath(file) {
        if (!file) return null;
        const resolved = path.resolve(config.mediaDir, String(file));
        const allowedRoot = path.resolve(rootDir) + path.sep;
        if (!resolved.startsWith(allowedRoot)) return null;
        return resolved;
    }

    function removeImage(file) {
        const target = resolveImagePath(file);
        if (!target) return;
        try {
            fs.rmSync(target, { force: true });
        } catch {
            // ignore cleanup errors
        }
    }

    function saveImage(file, folder) {
        if (!file || !file.buffer) {
            throw new HttpError(400, 'NO_IMAGE', 'Выберите картинку для афиши');
        }
        const buffer = file.buffer;
        if (buffer.length > MAX_POSTER_IMAGE_BYTES) {
            throw new HttpError(
                413,
                'IMAGE_TOO_LARGE',
                `Картинка слишком большая. Максимальный размер — ${Math.round(MAX_POSTER_IMAGE_BYTES / (1024 * 1024))} МБ`
            );
        }
        const type = detectImageType(buffer);
        if (!type) {
            throw new HttpError(400, 'BAD_IMAGE_TYPE', 'Поддерживаются только изображения JPEG, PNG и WebP');
        }
        const dir = folders[folder];
        fs.mkdirSync(dir, { recursive: true });
        const filename = `${crypto.randomUUID()}.${type.ext}`;
        const absolutePath = path.join(dir, filename);
        fs.writeFileSync(absolutePath, buffer, { flag: 'wx' });
        return path.posix.join('afisha', folder, filename);
    }

    function cleanTitle(value) {
        const title = String(value ?? '').trim();
        if (!title) throw new HttpError(400, 'VALIDATION_ERROR', 'Укажите название для афиши');
        if (title.length > 120) throw new HttpError(400, 'VALIDATION_ERROR', 'Название слишком длинное');
        return title;
    }

    function cleanDescription(value) {
        const description = String(value ?? '').trim();
        if (description.length > 2000) throw new HttpError(400, 'VALIDATION_ERROR', 'Описание слишком длинное');
        return description;
    }

    function getPosterRow(id) {
        return db.prepare('SELECT * FROM afisha_posters WHERE id = ?').get(Number(id)) || null;
    }

    function serializePoster(row) {
        if (!row) return null;
        return {
            id: row.id,
            title: row.title,
            description: row.description || '',
            imageFile: row.image_file,
            imageUrl: imageUrl(row.image_file, row.updated_at),
            createdAt: row.created_at,
            updatedAt: row.updated_at
        };
    }

    function listPosters() {
        return db
            .prepare('SELECT * FROM afisha_posters ORDER BY created_at ASC, id ASC')
            .all()
            .map(serializePoster);
    }

    function createPoster({ title, description, image }) {
        const cleanName = cleanTitle(title);
        const cleanText = cleanDescription(description);
        const imageFile = saveImage(image, 'posters');
        const now = nextTimestamp();
        try {
            const info = db
                .prepare(
                    `INSERT INTO afisha_posters (title, description, image_file, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?)`
                )
                .run(cleanName, cleanText, imageFile, now, now);
            return serializePoster(getPosterRow(Number(info.lastInsertRowid)));
        } catch (err) {
            removeImage(imageFile);
            throw err;
        }
    }

    function updatePoster(id, { title, description, image }) {
        const row = getPosterRow(id);
        if (!row) throw new HttpError(404, 'AFISHA_POSTER_NOT_FOUND', 'Запись афиши не найдена');
        const fields = [];
        const values = [];
        let nextImageFile = null;
        if (title !== undefined) {
            fields.push('title = ?');
            values.push(cleanTitle(title));
        }
        if (description !== undefined) {
            fields.push('description = ?');
            values.push(cleanDescription(description));
        }
        if (image) {
            nextImageFile = saveImage(image, 'posters');
            fields.push('image_file = ?');
            values.push(nextImageFile);
        }
        if (!fields.length) return serializePoster(row);
        fields.push('updated_at = ?');
        values.push(nextTimestamp(), row.id);
        try {
            db.prepare(`UPDATE afisha_posters SET ${fields.join(', ')} WHERE id = ?`).run(...values);
        } catch (err) {
            if (nextImageFile) removeImage(nextImageFile);
            throw err;
        }
        if (nextImageFile && row.image_file !== nextImageFile) removeImage(row.image_file);
        return serializePoster(getPosterRow(row.id));
    }

    function deletePoster(id) {
        const row = getPosterRow(id);
        if (!row) throw new HttpError(404, 'AFISHA_POSTER_NOT_FOUND', 'Запись афиши не найдена');
        db.prepare('DELETE FROM afisha_posters WHERE id = ?').run(row.id);
        removeImage(row.image_file);
        return true;
    }

    function getScreeningRow(id) {
        return (
            db
                .prepare('SELECT id, custom_poster_file, updated_at FROM screenings WHERE id = ?')
                .get(Number(id)) || null
        );
    }

    function setScreeningPoster(id, image) {
        const row = getScreeningRow(id);
        if (!row) throw new HttpError(404, 'SCREENING_NOT_FOUND', 'Сеанс не найден');
        const nextImageFile = saveImage(image, 'screenings');
        try {
            db.prepare('UPDATE screenings SET custom_poster_file = ?, updated_at = ? WHERE id = ?').run(
                nextImageFile,
                nextTimestamp(),
                row.id
            );
        } catch (err) {
            removeImage(nextImageFile);
            throw err;
        }
        if (row.custom_poster_file && row.custom_poster_file !== nextImageFile) {
            removeImage(row.custom_poster_file);
        }
        return { id: row.id, customPosterFile: nextImageFile };
    }

    function removeScreeningPoster(id) {
        const row = getScreeningRow(id);
        if (!row) throw new HttpError(404, 'SCREENING_NOT_FOUND', 'Сеанс не найден');
        db.prepare('UPDATE screenings SET custom_poster_file = NULL, updated_at = ? WHERE id = ?').run(
            nextTimestamp(),
            row.id
        );
        if (row.custom_poster_file) removeImage(row.custom_poster_file);
        return true;
    }

    return {
        listPosters,
        createPoster,
        updatePoster,
        deletePoster,
        setScreeningPoster,
        removeScreeningPoster,
        removeImage,
        imageUrl
    };
}

module.exports = { createAfishaService, detectImageType, MAX_POSTER_IMAGE_BYTES };
