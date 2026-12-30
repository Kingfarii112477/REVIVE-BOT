/** Shown for a photo the phone did not give, or took away again. */
export const LOST = 'The phone did not hand over this photo. Choose it again. If it is only in the cloud, download it to the phone first.';

/** Our own copy of a chosen photo. Android lets a page read a chosen file only for a while: with many photos the last ones would be gone before their turn. */
export async function takeIn(file, wait = 700) {
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => { setTimeout(r, wait * i); });
    try {
      const own = new File([await file.arrayBuffer()], file.name, { type: file.type, lastModified: file.lastModified });
      // Reading one byte back shows that the browser had room for it.
      if ((await own.slice(0, 1).arrayBuffer()).byteLength) return own;
    } catch { /* asked for again */ }
  }
  throw new Error(LOST);
}
