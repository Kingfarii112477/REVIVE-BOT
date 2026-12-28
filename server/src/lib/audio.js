/**
 * Audio helpers for WhatsApp voice notes, all in memory (nothing is written to disk).
 *
 * - WhatsApp voice notes are Ogg files with the Opus codec, mono.
 * - Gemini text-to-speech returns WAV (16-bit PCM, mono, 24 kHz). It does not offer
 *   Ogg/Opus output, so replies are encoded here with libopus (opusscript, WebAssembly).
 *
 * Ogg encapsulation follows RFC 3533 and RFC 7845 (Opus in Ogg).
 */
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let OpusScript = null;
function opus() {
  if (!OpusScript) OpusScript = require('opusscript');
  return OpusScript;
}

/** Can voice notes be encoded on this server? (The WebAssembly file must be deployed with the code.) */
export function opusStatus() {
  try {
    const O = opus();
    const enc = new O(24000, 1, O.Application.AUDIO);
    enc.delete();
    return { ok: true, engine: 'libopus (WebAssembly)' };
  } catch (err) {
    try {
      const O = opus();
      const enc = new O(24000, 1, O.Application.AUDIO, { wasm: false });
      enc.delete();
      return { ok: true, engine: 'libopus (JavaScript fallback, slower)', warning: err.message };
    } catch (err2) {
      return { ok: false, error: err2.message };
    }
  }
}

/** New Opus encoder/decoder; prefers WebAssembly and falls back to the pure-JS build. */
function opusCodec(rate, channels) {
  const O = opus();
  try {
    return new O(rate, channels, O.Application.AUDIO);
  } catch {
    return new O(rate, channels, O.Application.AUDIO, { wasm: false });
  }
}

// ------------------------------------------------------------------ Ogg CRC32
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

function oggCrc(buf) {
  let crc = 0;
  for (let i = 0; i < buf.length; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ buf[i]) & 0xff]) >>> 0;
  return crc >>> 0;
}

function oggPage({ packets, granule, serial, seq, bos = false, eos = false }) {
  const lacing = [];
  for (const p of packets) {
    let n = p.length;
    while (n >= 255) {
      lacing.push(255);
      n -= 255;
    }
    lacing.push(n);
  }
  if (lacing.length > 255) throw new Error('Ogg page has too many segments');
  const header = Buffer.alloc(27 + lacing.length);
  header.write('OggS', 0, 'latin1');
  header[4] = 0;
  header[5] = (bos ? 0x02 : 0) | (eos ? 0x04 : 0);
  header.writeBigInt64LE(BigInt(granule), 6);
  header.writeUInt32LE(serial >>> 0, 14);
  header.writeUInt32LE(seq >>> 0, 18);
  header.writeUInt32LE(0, 22);
  header[26] = lacing.length;
  Buffer.from(lacing).copy(header, 27);
  const page = Buffer.concat([header, ...packets]);
  page.writeUInt32LE(oggCrc(page), 22);
  return page;
}

/** Split an Ogg stream into packets (first logical stream only). */
export function oggPackets(buf) {
  const packets = [];
  let pending = [];
  let off = 0;
  let serial = null;
  while (off + 27 <= buf.length) {
    if (buf.toString('latin1', off, off + 4) !== 'OggS') {
      const next = buf.indexOf('OggS', off + 1, 'latin1');
      if (next < 0) break;
      off = next;
      continue;
    }
    const nseg = buf[off + 26];
    const pageSerial = buf.readUInt32LE(off + 14);
    const segTable = buf.subarray(off + 27, off + 27 + nseg);
    let dataOff = off + 27 + nseg;
    const pageLen = 27 + nseg + segTable.reduce((a, b) => a + b, 0);
    if (off + pageLen > buf.length) break;
    if (serial === null) serial = pageSerial;
    if (pageSerial === serial) {
      for (const len of segTable) {
        pending.push(buf.subarray(dataOff, dataOff + len));
        dataOff += len;
        if (len < 255) {
          packets.push(Buffer.concat(pending));
          pending = [];
        }
      }
    }
    off += pageLen;
  }
  return packets;
}

// ------------------------------------------------------------------ WAV
export function isWav(buf) {
  return buf.length > 44 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WAVE';
}

/** Parse a PCM WAV file: { sampleRate, channels, bitsPerSample, pcm } (pcm = little-endian bytes). */
export function parseWav(buf) {
  if (!isWav(buf)) throw new Error('Not a WAV file');
  let off = 12;
  let fmt = null;
  let pcm = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('latin1', off, off + 4);
    let size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bitsPerSample: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      // Streamed WAVs may carry a 0 or 0xFFFFFFFF size: take the rest of the file.
      if (!size || size === 0xffffffff || body + size > buf.length) size = buf.length - body;
      pcm = buf.subarray(body, body + size);
      break;
    }
    off = body + size + (size % 2);
  }
  if (!fmt || !pcm) throw new Error('WAV file has no audio data');
  if (fmt.format !== 1 && fmt.format !== 0xfffe) throw new Error('Only PCM WAV audio is supported');
  if (fmt.bitsPerSample !== 16) throw new Error('Only 16-bit WAV audio is supported');
  return { sampleRate: fmt.sampleRate, channels: fmt.channels, bitsPerSample: 16, pcm: Buffer.from(pcm.subarray(0, pcm.length - (pcm.length % (2 * fmt.channels)))) };
}

export function writeWav(pcm, sampleRate, channels = 1) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'latin1');
  header.write('fmt ', 12, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Mix interleaved 16-bit PCM down to mono. */
export function toMono(pcm, channels) {
  if (channels === 1) return pcm;
  const frames = Math.floor(pcm.length / (2 * channels));
  const out = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += pcm.readInt16LE((i * channels + c) * 2);
    out.writeInt16LE(Math.round(sum / channels), i * 2);
  }
  return out;
}

/** Linear-interpolation resampler for mono 16-bit PCM (speech quality is fine). */
export function resample(pcm, from, to) {
  if (from === to) return pcm;
  const n = Math.floor(pcm.length / 2);
  const outN = Math.floor((n * to) / from);
  const out = Buffer.alloc(outN * 2);
  for (let i = 0; i < outN; i++) {
    const pos = (i * from) / to;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, n - 1);
    const frac = pos - i0;
    const s = pcm.readInt16LE(i0 * 2) * (1 - frac) + pcm.readInt16LE(i1 * 2) * frac;
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s))), i * 2);
  }
  return out;
}

const OPUS_RATES = [8000, 12000, 16000, 24000, 48000];
const PRE_SKIP = 312; // libopus encoder delay at 48 kHz (6.5 ms)

/**
 * Encode mono 16-bit PCM into an Ogg/Opus voice note (WhatsApp format).
 * Returns { ogg, durationSec }.
 */
export function encodeOggOpus(pcmIn, sampleRate, { bitrate = 32000 } = {}) {
  let pcm = pcmIn;
  let rate = sampleRate;
  if (!OPUS_RATES.includes(rate)) {
    pcm = resample(pcm, rate, 24000);
    rate = 24000;
  }
  const frame = rate / 50; // 20 ms
  const samples = Math.floor(pcm.length / 2);
  const durationSec = samples / rate;
  // Pad to whole frames plus one frame so the encoder delay is flushed.
  const frames = Math.ceil(samples / frame) + 1;
  const padded = Buffer.alloc(frames * frame * 2);
  pcm.copy(padded, 0, 0, samples * 2);

  const enc = opusCodec(rate, 1);
  const packets = [];
  try {
    enc.setBitrate(bitrate);
    for (let f = 0; f < frames; f++) packets.push(enc.encode(padded.subarray(f * frame * 2, (f + 1) * frame * 2), frame));
  } finally {
    enc.delete();
  }

  const serial = crypto.randomBytes(4).readUInt32LE(0);
  const head = Buffer.alloc(19);
  head.write('OpusHead', 0, 'latin1');
  head[8] = 1; // version
  head[9] = 1; // mono
  head.writeUInt16LE(PRE_SKIP, 10);
  head.writeUInt32LE(sampleRate, 12); // original input rate (informational)
  head.writeInt16LE(0, 16); // output gain
  head[18] = 0; // mapping family: mono/stereo
  const vendor = Buffer.from('REVIVE PK voice (libopus)', 'utf8');
  const tags = Buffer.alloc(8 + 4 + vendor.length + 4);
  tags.write('OpusTags', 0, 'latin1');
  tags.writeUInt32LE(vendor.length, 8);
  vendor.copy(tags, 12);
  tags.writeUInt32LE(0, 12 + vendor.length);

  const pages = [oggPage({ packets: [head], granule: 0, serial, seq: 0, bos: true }), oggPage({ packets: [tags], granule: 0, serial, seq: 1 })];
  const per48 = 48000 / rate; // granule positions are always in 48 kHz samples
  const endGranule = PRE_SKIP + Math.round(samples * per48);
  let seq = 2;
  let done = 0;
  const PACKETS_PER_PAGE = 50; // about one second per page
  for (let i = 0; i < packets.length; i += PACKETS_PER_PAGE) {
    const chunk = packets.slice(i, i + PACKETS_PER_PAGE);
    done += chunk.length;
    const last = i + PACKETS_PER_PAGE >= packets.length;
    const granule = last ? Math.min(endGranule, done * frame * per48) : done * frame * per48;
    pages.push(oggPage({ packets: chunk, granule, serial, seq: seq++, eos: last }));
  }
  return { ogg: Buffer.concat(pages), durationSec };
}

/** Read the OpusHead of an Ogg/Opus file, or null when it is not Ogg/Opus. */
export function opusInfo(ogg) {
  const packets = oggPackets(ogg);
  const head = packets[0];
  if (!head || head.length < 19 || head.toString('latin1', 0, 8) !== 'OpusHead') return null;
  return { channels: head[9], preSkip: head.readUInt16LE(10), inputRate: head.readUInt32LE(12), packets };
}

/**
 * Decode an Ogg/Opus file (a customer's WhatsApp voice note) to mono 16-bit PCM.
 * Returns { pcm, sampleRate, durationSec }.
 */
export function decodeOggOpus(ogg, { sampleRate = 16000 } = {}) {
  const info = opusInfo(ogg);
  if (!info) throw new Error('Not an Ogg/Opus audio file');
  const channels = info.channels === 2 ? 2 : 1;
  const dec = opusCodec(sampleRate, channels);
  const out = [];
  try {
    for (const p of info.packets.slice(2)) {
      if (!p.length) continue;
      try {
        out.push(dec.decode(p));
      } catch {
        // A damaged packet is skipped rather than failing the whole note.
      }
    }
  } finally {
    dec.delete();
  }
  let pcm = toMono(Buffer.concat(out), channels);
  const skip = Math.round((info.preSkip * sampleRate) / 48000) * 2;
  pcm = pcm.subarray(Math.min(skip, pcm.length));
  return { pcm, sampleRate, durationSec: pcm.length / 2 / sampleRate };
}

/** Length of an Ogg/Opus file from its last granule position, without decoding. */
export function oggOpusDuration(ogg) {
  const info = opusInfo(ogg);
  if (!info) return null;
  const last = ogg.lastIndexOf('OggS', ogg.length - 1, 'latin1');
  if (last < 0 || last + 14 > ogg.length) return null;
  const granule = Number(ogg.readBigInt64LE(last + 6));
  return granule > info.preSkip ? (granule - info.preSkip) / 48000 : 0;
}

/** Root-mean-square level of 16-bit PCM (0 = silence). */
export function pcmRms(pcm) {
  const n = Math.floor(pcm.length / 2);
  if (!n) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const v = pcm.readInt16LE(i * 2);
    s += v * v;
  }
  return Math.sqrt(s / n);
}
