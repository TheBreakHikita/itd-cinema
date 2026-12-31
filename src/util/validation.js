const { z } = require('zod');
const net = require('net');
const { isValidTimezone, LOCAL_DATETIME_RE } = require('./time');
const { normalizeIp } = require('../ip');
const { isValidEmoji } = require('../emojis');

const emptyToNull = (value) => {
    if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed === '' ? null : trimmed;
    }
    return value === undefined ? undefined : value;
};

const optionalText = (max) =>
    z.preprocess(emptyToNull, z.string().max(max).nullable().optional());

const booleanField = z.preprocess((value) => {
    if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (['true', '1', 'on', 'yes'].includes(normalized)) return true;
        if (['false', '0', 'off', 'no', ''].includes(normalized)) return false;
    }
    return value;
}, z.boolean());

function isHttpUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
}

const adEmojiField = z.preprocess(
    (value) => {
        if (value === undefined) return undefined;
        if (value === null) return null;
        const emoji = String(value).trim();
        return emoji === '' ? null : emoji;
    },
    z.string().max(64).refine(isValidEmoji, 'Некорректный смайлик').nullable().optional()
);

const adLinkField = z.preprocess(
    (value) => {
        if (value === undefined) return undefined;
        if (value === null) return null;
        const text = String(value).trim();
        return text === '' ? null : text;
    },
    z
        .string()
        .max(1000, 'Ссылка слишком длинная')
        .refine(isHttpUrl, 'Ссылка должна начинаться с http:// или https://')
        .nullable()
        .optional()
);

const adNicknameField = z.preprocess(
    (value) => {
        if (value === undefined) return undefined;
        if (value === null) return '';
        return String(value).trim();
    },
    z.string().max(32, 'Ник должен быть не длиннее 32 символов').optional()
);

const loginSchema = z.object({
    username: z.string().trim().min(1).max(64),
    password: z.string().min(1).max(200)
});

const mediaFieldsSchema = z.object({
    kind: z.enum(['movie', 'intro', 'ad']).optional().default('movie'),
    title: optionalText(120),
    genre: optionalText(60),
    description: optionalText(2000),
    emoji: adEmojiField,
    nickname: adNicknameField,
    linkUrl: adLinkField,
    remotePriority: booleanField.optional().default(false)
});

const uploadInitSchema = z.object({
    name: z.string().trim().min(1).max(255),
    size: z.coerce.number().int().positive(),
    kind: z.enum(['movie', 'intro', 'ad']).optional().default('movie'),
    title: optionalText(120),
    genre: optionalText(60),
    description: optionalText(2000),
    emoji: adEmojiField,
    nickname: adNicknameField,
    linkUrl: adLinkField,
    remotePriority: booleanField.optional().default(false)
});

const adPatchSchema = z.object({
    emoji: adEmojiField,
    nickname: adNicknameField,
    linkUrl: adLinkField,
    enabled: booleanField.optional()
});

const adOrderSchema = z.object({
    ids: z.array(z.coerce.number().int().positive()).min(1).max(5000)
});

const mediaPatchSchema = z.object({
    title: z.string().trim().min(1).max(120).optional(),
    genre: z.preprocess((v) => (typeof v === 'string' ? v.trim() : v), z.string().max(60)).optional(),
    description: z.preprocess((v) => (typeof v === 'string' ? v.trim() : v), z.string().max(2000)).optional()
});

const youtubeSchema = z.object({
    url: z.string().trim().min(8).max(1000),
    title: optionalText(120),
    genre: optionalText(60),
    description: optionalText(2000)
});

const mediaLinkSchema = z.object({
    url: z.string().trim().min(8, 'Вставьте ссылку или код вставки плеера').max(4000, 'Ссылка или код слишком длинные'),
    title: optionalText(120),
    genre: optionalText(60),
    description: optionalText(2000)
});

const nullablePositiveInt = z.preprocess(
    (value) => {
        if (value === undefined) return undefined;
        if (value === null || value === '') return null;
        return value;
    },
    z.union([z.coerce.number().int().positive(), z.null()]).optional()
);

const nullableLocalDateTime = z.preprocess(
    (value) => {
        if (value === undefined) return undefined;
        if (value === null) return null;
        const text = String(value).trim();
        return text === '' ? null : text;
    },
    z
        .string()
        .regex(LOCAL_DATETIME_RE, 'Укажите дату и время в формате YYYY-MM-DDTHH:mm')
        .nullable()
        .optional()
);

const screeningBase = {
    mediaId: nullablePositiveInt,
    startsAtLocal: nullableLocalDateTime,
    autoStart: booleanField.optional(),
    titleOverride: optionalText(120),
    genreOverride: optionalText(60),
    descriptionOverride: optionalText(2000)
};

const afishaPosterCreateSchema = z.object({
    title: z.string().trim().min(1, 'Укажите название для афиши').max(120, 'Название слишком длинное'),
    description: optionalText(2000)
});

const afishaPosterPatchSchema = z.object({
    title: z.string().trim().min(1, 'Укажите название для афиши').max(120, 'Название слишком длинное').optional(),
    description: optionalText(2000)
});

const screeningCreateSchema = z.object({
    ...screeningBase,
    mediaId: nullablePositiveInt,
    startsAtLocal: nullableLocalDateTime,
    autoStart: booleanField.optional().default(true)
});

const screeningPatchSchema = z.object({
    mediaId: nullablePositiveInt,
    startsAtLocal: nullableLocalDateTime,
    autoStart: booleanField.optional(),
    titleOverride: optionalText(120),
    genreOverride: optionalText(60),
    descriptionOverride: optionalText(2000),
    status: z.enum(['scheduled', 'cancelled']).optional()
});

const timezoneSchema = z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine(isValidTimezone, 'Неизвестный часовой пояс');

const bannedWordsSchema = z
    .array(z.string().trim().min(1).max(50))
    .max(200)
    .transform((words) => Array.from(new Set(words.map((w) => w.toLowerCase()))));

const settingsPatchSchema = z.object({
    siteTitle: z.string().trim().min(1).max(80).optional(),
    hallName: z.string().trim().min(1).max(80).optional(),
    timezone: timezoneSchema.optional(),
    autoStartGraceMin: z.coerce.number().int().min(0).max(240).optional(),
    viewerLimit: z.coerce.number().int().min(0).max(100000).optional(),
    ipViewerLimit: z.coerce.number().int().min(0).max(1000).optional(),
    chatEnabled: booleanField.optional(),
    chatSlowModeSec: z.coerce.number().int().min(0).max(300).optional(),
    chatBlockLinks: booleanField.optional(),
    chatBlockZalgo: booleanField.optional(),
    chatBlockBannedWords: booleanField.optional(),
    chatAntiSpam: booleanField.optional(),
    externalEncodingEnabled: booleanField.optional(),
    introMediaId: z.preprocess(
        (value) => (value === undefined ? undefined : value === null || value === '' ? null : value),
        z.union([z.coerce.number().int().positive(), z.null()]).optional()
    ),
    introMediaIds: z
        .preprocess(
            (value) => (value === undefined ? undefined : value === null ? [] : value),
            z.array(z.coerce.number().int().positive()).max(500).optional()
        ),
    shuffleAds: booleanField.optional(),
    shuffleIntros: booleanField.optional(),
    adsOncePerDay: booleanField.optional(),
    introsOncePerDay: booleanField.optional(),
    snowEnabled: booleanField.optional(),
    bannedWords: z.preprocess((value) => {
        if (typeof value === 'string') {
            return value
                .split(/[\n,]+/)
                .map((w) => w.trim())
                .filter(Boolean);
        }
        return value;
    }, bannedWordsSchema.optional())
});

const passwordSchema = z.object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().min(10, 'Новый пароль должен быть не короче 10 символов').max(200)
});

const playbackStartSchema = z.object({
    mediaId: z.coerce.number().int().positive(),
    screeningId: z.coerce.number().int().positive().optional()
});

const seekSchema = z.object({
    positionSec: z.coerce.number().finite().min(0).max(24 * 60 * 60)
});

const GUEST_NICKNAME_RE = /^[\p{Script=Cyrillic}A-Za-z0-9]+$/u;
const GUEST_NICKNAME_RULE = 'Ник может содержать только кириллицу, латиницу и цифры';

const registerSchema = z.object({
    nickname: z
        .string()
        .trim()
        .min(1, 'Введите ник')
        .max(32, 'Ник должен быть не длиннее 32 символов')
        .regex(GUEST_NICKNAME_RE, GUEST_NICKNAME_RULE),
    emoji: z
        .preprocess((value) => {
            if (value === undefined || value === null) return null;
            const emoji = String(value).trim();
            return emoji === '' ? null : emoji;
        }, z.string().max(64).refine(isValidEmoji, 'Некорректный смайлик').nullable())
        .optional()
});

const chatMessageSchema = z.object({
    text: z.string().trim().min(1).max(500)
});

const restrictionIpSchema = z
    .string()
    .trim()
    .min(2, 'Укажите IP-адрес')
    .max(64, 'IP-адрес слишком длинный')
    .transform((value) => normalizeIp(value))
    .refine((value) => net.isIP(value) !== 0, 'Некорректный IP-адрес');

const restrictionDurationSchema = z.preprocess((value) => {
    if (value === '' || value === null || value === undefined) return null;
    if (typeof value === 'string') {
        const num = Number(value);
        return Number.isFinite(num) ? num : value;
    }
    return value;
}, z.union([z.number().int().min(1, 'Минимальный срок — 1 минута').max(525600, 'Слишком большой срок'), z.null()]));

const restrictionSetSchema = z.object({
    ip: restrictionIpSchema,
    reason: z.string().trim().min(1, 'Укажите причину ограничения').max(300, 'Причина слишком длинная'),
    durationMinutes: restrictionDurationSchema
});

const restrictionIpOnlySchema = z.object({
    ip: restrictionIpSchema
});

const screeningVisibilitySchema = z.object({
    hidden: booleanField
});

const queueAddSchema = z.object({
    mediaId: z.coerce.number().int().positive(),
    afterScreeningId: z
        .preprocess(
            (value) => (value === undefined || value === null || value === '' ? null : value),
            z.coerce.number().int().positive().nullable()
        )
        .optional()
});

const queueOrderSchema = z.object({
    ids: z.array(z.coerce.number().int().positive()).min(1).max(5000)
});

const encoderPatchSchema = z.object({
    enabled: booleanField
});

function formatZodError(error) {
    const first = error.issues && error.issues[0];
    if (!first) return 'Некорректные данные';
    return first.message || 'Некорректные данные';
}

module.exports = {
    loginSchema,
    mediaFieldsSchema,
    uploadInitSchema,
    mediaPatchSchema,
    adPatchSchema,
    adOrderSchema,
    youtubeSchema,
    mediaLinkSchema,
    afishaPosterCreateSchema,
    afishaPosterPatchSchema,
    screeningCreateSchema,
    screeningPatchSchema,
    settingsPatchSchema,
    passwordSchema,
    playbackStartSchema,
    seekSchema,
    registerSchema,
    chatMessageSchema,
    restrictionSetSchema,
    restrictionIpOnlySchema,
    screeningVisibilitySchema,
    queueAddSchema,
    queueOrderSchema,
    encoderPatchSchema,
    formatZodError
};
