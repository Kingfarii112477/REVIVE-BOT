import {
  ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality, WebMOutputFormat,
} from 'mediabunny';
import './mediaWorker.js';

/** WhatsApp buyers get the first 90 seconds at 720p (server/src/lib/media.js), so nothing beyond that is uploaded. */
const SECONDS = 90;
const SHORT_SIDE = 720;
const VIDEO_BITRATE = 4_000_000;

const TARGETS = [
  { mime: 'video/mp4', ext: 'mp4', format: () => new Mp4OutputFormat(), video: 'avc', audio: 'aac' },
  // Browsers without an H.264 or AAC encoder.
  { mime: 'video/webm', ext: 'webm', format: () => new WebMOutputFormat(), video: 'vp9', audio: 'opus' },
  { mime: 'video/webm', ext: 'webm', format: () => new WebMOutputFormat(), video: 'vp8', audio: 'opus' },
];

/** Keep the phone's screen on: a locked phone pauses the page in the middle of the work. */
async function keepAwake() {
  try {
    const lock = await navigator.wakeLock.request('screen');
    return () => lock.release().catch(() => {});
  } catch {
    return () => {};
  }
}

const even = (v) => Math.max(2, Math.round(v / 2) * 2);

async function smallerPicture(track) {
  const [w, h, stats] = [await track.getDisplayWidth(), await track.getDisplayHeight(), await track.computePacketStats(120)];
  const scale = Math.min(1, SHORT_SIDE / Math.min(w, h));
  return {
    width: even(w * scale),
    height: even(h * scale),
    fit: 'contain',
    quality: new Quality({ bitrate: VIDEO_BITRATE }),
    forceTranscode: true,
    ...(stats.averagePacketRate > 31 ? { frameRate: 30 } : {}),
  };
}

/**
 * Make a video that is too big for Cloudinary fit, on the phone itself: the file is read piece by piece,
 * cut to the first 90 seconds and, when that is still too big, scaled down to 720p.
 * Returns { file, silent }; silent = this browser could not keep the sound.
 */
export async function shrinkVideo(file, { maxBytes, onProgress }) {
  const release = await keepAwake();
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    let picture;
    let seconds;
    try {
      picture = await input.getPrimaryVideoTrack();
      seconds = await input.computeDuration();
    } catch {
      picture = null;
    }
    if (!picture) throw new Error('This big video could not be read. Save it as MP4 or MOV and try again.');

    const convert = async (target, options) => {
      const output = new Output({ format: target.format(), target: new BufferTarget() });
      const conversion = await Conversion.init({
        input, output, tracks: 'primary', showWarnings: false, ...(seconds > SECONDS ? { trim: { start: 0, end: SECONDS } } : {}), ...options,
      });
      const lost = (type) => conversion.discardedTracks.some((d) => d.track.type === type && !['discarded_by_user', 'max_track_count_reached', 'max_track_count_of_type_reached'].includes(d.reason));
      return {
        usable: conversion.isValid && !lost('video'),
        silent: lost('audio'),
        run: async () => {
          conversion.onProgress = (p) => onProgress?.(p);
          await conversion.execute();
          return new File([output.target.buffer], `${file.name.replace(/\.[^.]+$/, '')}.${target.ext}`, { type: target.mime });
        },
      };
    };

    // Cutting without re-encoding takes seconds and keeps the full quality.
    if (seconds > SECONDS && (file.size * SECONDS) / seconds < maxBytes * 0.9) {
      try {
        const cut = await convert(TARGETS[0], { copy: { mode: 'forced' } });
        if (cut.usable && !cut.silent) {
          const out = await cut.run();
          if (out.size <= maxBytes) return { file: out, silent: false };
        }
      } catch { /* scale it down instead */ }
    }

    const video = await smallerPicture(picture);
    let silentChoice = null;
    // Sound that already has the right format is copied as it is.
    for (const target of TARGETS) {
      const attempt = await convert(target, { video: { ...video, codec: target.video }, audio: { codec: target.audio } });
      if (!attempt.usable) continue;
      if (!attempt.silent) return { file: await attempt.run(), silent: false };
      silentChoice ||= attempt;
    }
    if (silentChoice) return { file: await silentChoice.run(), silent: true };
    throw new Error('This browser cannot make the video smaller. Open the dashboard on the phone that recorded it, or trim the video below 100 MB.');
  } finally {
    input.dispose();
    release();
  }
}
