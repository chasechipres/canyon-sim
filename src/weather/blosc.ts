// Unpacks the compressed blocks NOAA's weather model is stored in: Blosc 1 with LZ4 and byte shuffling, the only kind the
// archive uses. Written from the published formats (c-blosc README_CHUNK_FORMAT, lz4_Block_format) to save a download.

/** One LZ4 block: runs of plain bytes, each followed by a copy of something already written. */
function lz4(src: Uint8Array, out: Uint8Array) {
  let i = 0, o = 0;
  while (i < src.length) {
    const token = src[i++];
    let run = token >> 4;
    if (run === 15) for (let b = 255; b === 255; run += b) b = src[i++];
    if (i + run > src.length || o + run > out.length) throw new Error("the weather file is damaged");
    out.set(src.subarray(i, i + run), o);
    i += run;
    o += run;
    if (i >= src.length) break; // the last run has no copy after it
    const back = src[i] | (src[i + 1] << 8);
    i += 2;
    let copy = token & 15;
    if (copy === 15) for (let b = 255; b === 255; copy += b) b = src[i++];
    copy += 4;
    if (!back || back > o || o + copy > out.length) throw new Error("the weather file is damaged");
    for (let from = o - back, end = o + copy; o < end; ) out[o++] = out[from++]; // may overlap itself
  }
  if (o !== out.length) throw new Error("the weather file is damaged");
}

export function unblosc(buf: ArrayBuffer): Uint8Array {
  const src = new Uint8Array(buf), v = new DataView(buf);
  const flags = src[2], size = src[3], total = v.getUint32(4, true), block = v.getUint32(8, true);
  if (v.getUint32(12, true) !== src.length) throw new Error("the weather file is cut short");
  if (flags & 2) return src.slice(16, 16 + total); // stored as it is
  if (flags >> 5 !== 1 || flags & 4) throw new Error("the weather file is packed in a way this can't read");
  const out = new Uint8Array(total);
  for (let k = 0; k * block < total; k++) {
    const length = Math.min(block, total - k * block), whole = length === block;
    // Full blocks are cut into one stream per byte of a number; a short last block isn't.
    const streams = !(flags & 16) && whole && size <= 16 && block / size >= 128 ? size : 1;
    const part = length / streams, plain = new Uint8Array(length);
    let at = v.getUint32(16 + 4 * k, true);
    for (let s = 0; s < streams; s++) {
      const packed = v.getInt32(at, true);
      at += 4;
      const to = plain.subarray(s * part, (s + 1) * part), from = src.subarray(at, at + packed);
      if (packed === part) to.set(from);
      else lz4(from, to);
      at += packed;
    }
    const o = k * block;
    if (!(flags & 1) || size === 1) {
      out.set(plain, o);
      continue;
    }
    // Shuffled: all the first bytes, then all the second bytes, and so on.
    const count = Math.floor(length / size);
    for (let b = 0; b < size; b++) for (let i = 0; i < count; i++) out[o + i * size + b] = plain[b * count + i];
    out.set(plain.subarray(count * size), o + count * size);
  }
  return out;
}

/** Bytes to numbers, for the kinds the archive has used: half, single and double precision. */
export function numbers(bytes: Uint8Array, kind: string): Float32Array {
  const b = bytes.slice().buffer;
  if (kind === "<f4") return new Float32Array(b);
  if (kind === "<f8") return Float32Array.from(new Float64Array(b));
  if (kind !== "<f2") throw new Error(`can't read numbers stored as ${kind}`);
  return Float32Array.from(new Uint16Array(b), (h) => {
    const sign = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
    return e === 31 ? (m ? NaN : sign * Infinity) : e ? sign * 2 ** (e - 15) * (1 + m / 1024) : sign * 2 ** -24 * m;
  });
}
