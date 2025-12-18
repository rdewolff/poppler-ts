import { PopplerError } from "../errors.js";
import { RasterImage } from "../raster-image.js";

export function encodePng(image: RasterImage, opts?: { dpi?: number }): Uint8Array {
  if (!image.isValid()) throw new PopplerError("internal", "Invalid image");

  const prepared = image.format === "mono1" ? image.toRgba32() : image;

  let colorType: number;
  let bpp: number;
  if (prepared.format === "rgba32") {
    colorType = 6;
    bpp = 4;
  } else if (prepared.format === "rgb24") {
    colorType = 2;
    bpp = 3;
  } else if (prepared.format === "gray8") {
    colorType = 0;
    bpp = 1;
  } else {
    throw new PopplerError("unsupported_feature", `Unsupported PNG input format: ${prepared.format}`);
  }

  const raw = new Uint8Array(prepared.height * (1 + prepared.width * bpp));
  for (let y = 0; y < prepared.height; y++) {
    const dst = y * (1 + prepared.width * bpp);
    raw[dst] = 0; // filter type 0
    const srcRow = y * prepared.bytesPerRow;
    const rowBytes = prepared.width * bpp;
    raw.set(prepared.data.subarray(srcRow, srcRow + rowBytes), dst + 1);
  }

  const idat = zlibStore(raw);
  const chunks: Uint8Array[] = [];

  chunks.push(PNG_SIG);
  chunks.push(pngChunk("IHDR", ihdr(prepared.width, prepared.height, 8, colorType)));
  if (opts?.dpi) chunks.push(pngChunk("pHYs", physFromDpi(opts.dpi)));
  chunks.push(pngChunk("IDAT", idat));
  chunks.push(pngChunk("IEND", new Uint8Array()));

  return concatMany(chunks);
}

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function ihdr(width: number, height: number, bitDepth: number, colorType: number): Uint8Array {
  const out = new Uint8Array(13);
  writeU32BE(out, 0, width >>> 0);
  writeU32BE(out, 4, height >>> 0);
  out[8] = bitDepth & 0xff;
  out[9] = colorType & 0xff;
  out[10] = 0; // compression
  out[11] = 0; // filter
  out[12] = 0; // interlace
  return out;
}

function physFromDpi(dpi: number): Uint8Array {
  const ppm = Math.max(0, Math.round(dpi * 39.37007874015748)); // pixels-per-meter
  const out = new Uint8Array(9);
  writeU32BE(out, 0, ppm >>> 0);
  writeU32BE(out, 4, ppm >>> 0);
  out[8] = 1; // unit = meter
  return out;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  if (type.length !== 4) throw new PopplerError("internal", "Invalid PNG chunk type");
  const typeBytes = ascii(type);
  const out = new Uint8Array(8 + data.length + 4);
  writeU32BE(out, 0, data.length >>> 0);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crc = crc32(concatMany([typeBytes, data]));
  writeU32BE(out, 8 + data.length, crc >>> 0);
  return out;
}

function zlibStore(raw: Uint8Array): Uint8Array {
  // zlib header (CMF/FLG) for deflate with 32K window, "fastest" compression settings.
  const header = new Uint8Array([0x78, 0x01]);

  const blocks: Uint8Array[] = [header];
  let pos = 0;
  while (pos < raw.length) {
    const remaining = raw.length - pos;
    const len = Math.min(65535, remaining);
    const final = pos + len >= raw.length ? 1 : 0;

    const block = new Uint8Array(5 + len);
    block[0] = final; // BFINAL=final, BTYPE=00 (stored)
    block[1] = len & 0xff;
    block[2] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    block[3] = nlen & 0xff;
    block[4] = (nlen >>> 8) & 0xff;
    block.set(raw.subarray(pos, pos + len), 5);
    blocks.push(block);
    pos += len;
  }

  const adler = adler32(raw);
  const trailer = new Uint8Array(4);
  writeU32BE(trailer, 0, adler >>> 0);
  blocks.push(trailer);

  return concatMany(blocks);
}

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + (data[i] ?? 0)) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = (CRC_TABLE[(c ^ (data[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeU32BE(buf: Uint8Array, off: number, v: number): void {
  buf[off + 0] = (v >>> 24) & 0xff;
  buf[off + 1] = (v >>> 16) & 0xff;
  buf[off + 2] = (v >>> 8) & 0xff;
  buf[off + 3] = v & 0xff;
}

function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function concatMany(chunks: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const c of chunks) len += c.length;
  const out = new Uint8Array(len);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
