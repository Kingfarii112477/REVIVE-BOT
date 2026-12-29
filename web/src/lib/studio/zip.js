/** A plain ZIP of files that are already compressed (JPEG): stored as they are. files: [{ name, data: Uint8Array }] */
const TABLE = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  return c;
});
const crc32 = (data) => {
  let c = 0xffffffff;
  for (const b of data) c = (c >>> 8) ^ TABLE[(c ^ b) & 255];
  return (c ^ 0xffffffff) >>> 0;
};
const bytes = (...fields) => {
  const out = new DataView(new ArrayBuffer(fields.reduce((n, [size]) => n + size, 0)));
  let at = 0;
  for (const [size, v] of fields) {
    if (size === 2) out.setUint16(at, v, true); else out.setUint32(at, v, true);
    at += size;
  }
  return new Uint8Array(out.buffer);
};

export function zip(files) {
  const parts = [];
  const list = [];
  let at = 0;
  for (const { name, data } of files) {
    const title = new TextEncoder().encode(name);
    // Version 2.0, names in UTF-8, stored, 1 January 2026.
    const about = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, (46 << 9) | (1 << 5) | 1], [4, crc32(data)], [4, data.length], [4, data.length], [2, title.length], [2, 0]];
    const head = bytes([4, 0x04034b50], ...about);
    parts.push(head, title, data);
    list.push(bytes([4, 0x02014b50], [2, 20], ...about, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]), title);
    at += head.length + title.length + data.length;
  }
  const size = list.reduce((n, p) => n + p.length, 0);
  return new Blob([...parts, ...list, bytes([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0])], { type: 'application/zip' });
}
