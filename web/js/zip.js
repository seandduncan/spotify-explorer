// Minimal zip reader for the Spotify export: stored and deflate entries, no zip64.
// Uses the browser's DecompressionStream, so there are no dependencies.
export async function listZip(file) {
  const tailLen = Math.min(file.size, 65557);
  const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This file is not a zip archive, or it is incomplete. Try downloading it again.');
  const bad = () => new Error('This zip looks damaged. Try downloading the export again.');
  const count = tail.getUint16(eocd + 10, true);
  const cdSize = tail.getUint32(eocd + 12, true);
  const cdOff = tail.getUint32(eocd + 16, true);
  if (cdOff + cdSize > file.size || cdSize < 46 * count) throw bad();
  const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const out = [];
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > cdSize || cd.getUint32(p, true) !== 0x02014b50) throw bad();
    const method = cd.getUint16(p + 10, true);
    const csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true), extraLen = cd.getUint16(p + 30, true), commLen = cd.getUint16(p + 32, true);
    const local = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    if (local + 30 > file.size || csize === 0xffffffff || usize === 0xffffffff) throw bad();
    out.push({ name, method, csize, usize, local });
    p += 46 + nameLen + extraLen + commLen;
  }
  return out;
}

export async function readZipText(file, e) {
  const h = new DataView(await file.slice(e.local, e.local + 30).arrayBuffer());
  const start = e.local + 30 + h.getUint16(26, true) + h.getUint16(28, true);
  if (start + e.csize > file.size) throw new Error('This zip looks damaged. Try downloading the export again.');
  if (e.usize > 1024 * 1024 * 1024) throw new Error(`${e.name} is too large to read in a browser.`);
  const blob = file.slice(start, start + e.csize);
  if (e.method === 0) return blob.text();
  if (e.method !== 8) throw new Error(`Unsupported zip compression in ${e.name}.`);
  return new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
}
