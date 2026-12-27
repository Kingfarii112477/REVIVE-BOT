import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny';
import './mediaWorker.js';
import { cellOf, COLS, cropOf, findTurn, FRAMES, stepTimes } from './spin.js';

const LOOKS = 96; // small pictures along the video, for the preview and to find one full turn
const LOOK_SIZE = 320;
const GREY = 24;
const MAX_BYTES = 3.6 * 1024 * 1024; // one upload may hold about 4.5 MB when the app runs as functions on Netlify

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

function greyOf(canvas, small) {
  const ctx = small.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, GREY, GREY);
  const { data } = ctx.getImageData(0, 0, GREY, GREY);
  return Array.from({ length: GREY * GREY }, (_, i) => 0.3 * data[i * 4] + 0.59 * data[i * 4 + 1] + 0.11 * data[i * 4 + 2]);
}

/**
 * Read a video of a turning pair, on this device: nothing is uploaded yet.
 * Returns { looks: [{ time, canvas }], turn, width, height, close, track }.
 */
export async function readTurnVideo(file, onProgress) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack().catch(() => null);
    if (!track) throw new Error('This file is not a video that can be read. Choose an MP4 or MOV from your phone.');
    if (!(await track.canDecode())) throw new Error('This browser cannot open this video. Open the dashboard in Chrome or Safari on the phone that recorded it.');
    const [width, height, first, end] = [await track.getDisplayWidth(), await track.getDisplayHeight(), Math.max(0, await track.getFirstTimestamp()), await track.computeDuration()];
    const seconds = end - first;
    if (seconds < 3) throw new Error('The video is too short. Let the pair make one full turn, about 15 to 20 seconds.');
    if (seconds > 120) throw new Error('The video is longer than 2 minutes. One full turn of 15 to 20 seconds is enough.');
    const times = Array.from({ length: LOOKS }, (_, i) => first + (seconds * i) / LOOKS);
    const scale = Math.min(1, LOOK_SIZE / Math.min(width, height));
    const sink = new CanvasSink(track, { width: Math.round(width * scale), height: Math.round(height * scale), fit: 'fill' });
    const small = canvasOf(GREY, GREY);
    const looks = [];
    const greys = [];
    let i = 0;
    for await (const shot of sink.canvasesAtTimestamps(times)) {
      if (shot) {
        looks.push({ time: times[i], canvas: shot.canvas });
        greys.push(greyOf(shot.canvas, small));
      }
      onProgress?.(++i / LOOKS);
    }
    if (looks.length < FRAMES) throw new Error('This video could not be read completely. Record it again, 15 to 20 seconds.');
    return { looks, turn: findTurn(looks.map((l) => l.time), greys), width, height, track, first, end, close: () => input.dispose() };
  } catch (e) {
    input.dispose();
    throw e;
  }
}

/** Put the steps of the chosen turn into one picture. */
export async function makeSpinPicture(video, { start, end, reverse, at }, onProgress) {
  const crop = cropOf(video.width, video.height, at);
  const cell = cellOf(crop);
  const sheet = canvasOf(cell.width * COLS, cell.height * (FRAMES / COLS));
  const ctx = sheet.getContext('2d');
  const sink = new CanvasSink(video.track, { ...cell, fit: 'fill', crop, poolSize: 2 });
  const order = stepTimes(start, end, reverse).map((time, step) => ({ time, step })).sort((a, b) => a.time - b.time);
  let n = 0;
  for await (const shot of sink.canvasesAtTimestamps(order.map((o) => o.time))) {
    if (!shot) throw new Error('A part of the video could not be read. Move the start a little later and try again.');
    const { step } = order[n];
    ctx.drawImage(shot.canvas, (step % COLS) * cell.width, Math.floor(step / COLS) * cell.height, cell.width, cell.height);
    onProgress?.(++n / FRAMES);
  }
  for (const quality of [0.82, 0.7, 0.55, 0.4]) {
    // Safari cannot write WebP and would answer with a big PNG.
    let blob = await new Promise((r) => { sheet.toBlob(r, 'image/webp', quality); });
    if (blob?.type !== 'image/webp') blob = await new Promise((r) => { sheet.toBlob(r, 'image/jpeg', quality); });
    if (!blob) break;
    if (blob.size <= MAX_BYTES) {
      return { file: new File([blob], `spin.${blob.type === 'image/webp' ? 'webp' : 'jpg'}`, { type: blob.type }), frames: FRAMES, cols: COLS, ...cell };
    }
  }
  throw new Error('The 360° picture could not be made on this device. Try again on another phone or a computer.');
}
