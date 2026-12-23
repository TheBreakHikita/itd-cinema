'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

function defaultDataDir() {
    if (process.env.ITD_ENCODER_DATA_DIR) return path.resolve(process.env.ITD_ENCODER_DATA_DIR);
    const base = process.env.LOCALAPPDATA || process.env.APPDATA || os.homedir();
    return path.join(base, 'itd-encoder');
}

const DATA_DIR = defaultDataDir();
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const DEFAULTS = {
    serverUrl: '',
    token: '',
    name: os.hostname() || 'Компьютер',
    paused: false,
    workDir: path.join(DATA_DIR, 'work'),
    ffmpegBin: 'ffmpeg',
    ffprobeBin: 'ffprobe',
    panelPort: 4780,
    pollMs: 2000,
    heartbeatMs: 10000,
    chunkBytes: 32 * 1024 * 1024
};

function loadConfig() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    let fileConfig = {};
    try {
        fileConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    } catch {
        fileConfig = {};
    }
    const env = process.env;
    const cfg = { ...DEFAULTS, ...(fileConfig && typeof fileConfig === 'object' ? fileConfig : {}) };
    if (env.ITD_ENCODER_SERVER) cfg.serverUrl = env.ITD_ENCODER_SERVER;
    if (env.ITD_ENCODER_TOKEN) cfg.token = env.ITD_ENCODER_TOKEN;
    if (env.ITD_ENCODER_NAME) cfg.name = env.ITD_ENCODER_NAME;
    if (env.ITD_ENCODER_WORK_DIR) cfg.workDir = path.resolve(env.ITD_ENCODER_WORK_DIR);
    if (env.FFMPEG_BIN) cfg.ffmpegBin = env.FFMPEG_BIN;
    if (env.FFPROBE_BIN) cfg.ffprobeBin = env.FFPROBE_BIN;
    if (env.ITD_ENCODER_PANEL_PORT) cfg.panelPort = Number(env.ITD_ENCODER_PANEL_PORT) || DEFAULTS.panelPort;
    cfg.serverUrl = String(cfg.serverUrl || '').trim().replace(/\/+$/, '');
    cfg.name = String(cfg.name || DEFAULTS.name).trim().slice(0, 80) || DEFAULTS.name;
    cfg.panelPort = Number(cfg.panelPort) || DEFAULTS.panelPort;
    cfg.pollMs = Math.max(500, Number(cfg.pollMs) || DEFAULTS.pollMs);
    cfg.heartbeatMs = Math.max(2000, Number(cfg.heartbeatMs) || DEFAULTS.heartbeatMs);
    cfg.chunkBytes = Math.max(1024 * 1024, Number(cfg.chunkBytes) || DEFAULTS.chunkBytes);
    cfg.workDir = path.resolve(cfg.workDir || DEFAULTS.workDir);
    return cfg;
}

function saveConfig(cfg) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const data = {
        serverUrl: cfg.serverUrl || '',
        token: cfg.token || '',
        name: cfg.name || DEFAULTS.name,
        paused: Boolean(cfg.paused),
        workDir: cfg.workDir || DEFAULTS.workDir,
        ffmpegBin: cfg.ffmpegBin || DEFAULTS.ffmpegBin,
        ffprobeBin: cfg.ffprobeBin || DEFAULTS.ffprobeBin,
        panelPort: cfg.panelPort || DEFAULTS.panelPort,
        pollMs: cfg.pollMs || DEFAULTS.pollMs,
        heartbeatMs: cfg.heartbeatMs || DEFAULTS.heartbeatMs,
        chunkBytes: cfg.chunkBytes || DEFAULTS.chunkBytes
    };
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(data, null, 2));
    try {
        fs.chmodSync(CONFIG_PATH, 0o600);
    } catch {
        // Windows ACLs are used instead
    }
}

module.exports = { loadConfig, saveConfig, CONFIG_PATH, DATA_DIR, DEFAULTS };
