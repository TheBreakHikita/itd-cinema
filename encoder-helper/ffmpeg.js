'use strict';

const { runProcess, transcodeVideo } = require('../shared/transcode');

async function checkTools({ ffmpegBin, ffprobeBin }) {
    const [ffmpeg, ffprobe] = await Promise.all([
        runProcess(ffmpegBin, ['-version'], { timeoutMs: 15000 }),
        runProcess(ffprobeBin, ['-version'], { timeoutMs: 15000 })
    ]);
    const firstLine = (text) => String(text || '').split(/\r?\n/)[0].trim();
    return {
        ok: true,
        ffmpeg: firstLine(ffmpeg.stdout || ffmpeg.stderr),
        ffprobe: firstLine(ffprobe.stdout || ffprobe.stderr)
    };
}

async function testEncoders({ ffmpegBin }) {
    const { stdout } = await runProcess(ffmpegBin, ['-hide_banner', '-encoders'], { timeoutMs: 15000 });
    const hasH264 = /\blibx264\b/.test(stdout);
    const hasAac = /\baac\b/.test(stdout);
    return { libx264: hasH264, aac: hasAac, ok: hasH264 && hasAac };
}

async function transcodeLocal({ ffmpegBin, ffprobeBin, source, output, durationSec, profile, onProgress, onLine, signal }) {
    const config = {
        ffmpegBin,
        ffprobeBin,
        maxHeight: profile && profile.maxHeight ? profile.maxHeight : 720,
        ffmpegTimeoutMs: 6 * 60 * 60 * 1000
    };
    await transcodeVideo(config, {
        source,
        output,
        durationSec,
        profile: profile || {},
        onProgress,
        onLine,
        signal
    });
}

module.exports = { checkTools, testEncoders, transcodeLocal };
