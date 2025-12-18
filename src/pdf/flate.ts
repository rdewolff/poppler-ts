import { PopplerError } from "../errors.js";

export function inflateZlib(data: Uint8Array): Uint8Array {
  if (data.length < 2) throw new PopplerError("invalid_pdf", "Invalid zlib stream");
  const cmf = data[0] ?? 0;
  const flg = data[1] ?? 0;
  if ((cmf & 0x0f) !== 8) throw new PopplerError("invalid_pdf", "Unsupported zlib compression method");
  if (((cmf << 8) | flg) % 31 !== 0) throw new PopplerError("invalid_pdf", "Invalid zlib header check");
  const fdict = (flg & 0x20) !== 0;
  let pos = 2;
  if (fdict) pos += 4;
  const raw = inflateRaw(data.subarray(pos));
  return raw;
}

function inflateRaw(data: Uint8Array): Uint8Array {
  const bits = new BitReader(data);
  const out: number[] = [];
  while (true) {
    const bfinal = bits.readBits(1);
    const btype = bits.readBits(2);
    if (btype === 0) {
      bits.alignToByte();
      const len = bits.readUint16();
      const nlen = bits.readUint16();
      if (((len ^ 0xffff) & 0xffff) !== nlen) throw new PopplerError("invalid_pdf", "Invalid stored block length");
      for (let i = 0; i < len; i++) out.push(bits.readByte());
    } else if (btype === 1) {
      const litLen = fixedLitLenTable();
      const dist = fixedDistTable();
      decodeHuffmanBlocks(bits, out, litLen, dist);
    } else if (btype === 2) {
      const { litLenTable, distTable } = readDynamicTables(bits);
      decodeHuffmanBlocks(bits, out, litLenTable, distTable);
    } else {
      throw new PopplerError("invalid_pdf", "Invalid deflate block type");
    }
    if (bfinal) break;
  }
  return new Uint8Array(out);
}

function decodeHuffmanBlocks(bits: BitReader, out: number[], litLen: HuffmanTable, dist: HuffmanTable): void {
  while (true) {
    const sym = litLen.decode(bits);
    if (sym < 256) {
      out.push(sym);
      continue;
    }
    if (sym === 256) return; // end of block

    const len = decodeLength(bits, sym);
    const distSym = dist.decode(bits);
    const distance = decodeDistance(bits, distSym);

    const start = out.length - distance;
    if (start < 0) throw new PopplerError("invalid_pdf", "Invalid back-reference distance");
    for (let i = 0; i < len; i++) out.push(out[start + i] ?? 0);
  }
}

function decodeLength(bits: BitReader, sym: number): number {
  // RFC1951 length codes 257..285
  if (sym === 285) return 258;
  const idx = sym - 257;
  if (idx < 0 || idx >= LENGTH_BASE.length) throw new PopplerError("invalid_pdf", "Invalid length symbol");
  const base = LENGTH_BASE[idx] ?? 0;
  const extra = LENGTH_EXTRA[idx] ?? 0;
  const add = extra ? bits.readBits(extra) : 0;
  return base + add;
}

function decodeDistance(bits: BitReader, sym: number): number {
  if (sym < 0 || sym >= DIST_BASE.length) throw new PopplerError("invalid_pdf", "Invalid distance symbol");
  const base = DIST_BASE[sym] ?? 0;
  const extra = DIST_EXTRA[sym] ?? 0;
  const add = extra ? bits.readBits(extra) : 0;
  return base + add;
}

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];

const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193,
  12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];

class BitReader {
  readonly bytes: Uint8Array;
  pos = 0;
  bitbuf = 0;
  bitcnt = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  readBits(n: number): number {
    while (this.bitcnt < n) {
      const b = this.bytes[this.pos++];
      if (b === undefined) throw new PopplerError("invalid_pdf", "Unexpected EOF in deflate stream");
      this.bitbuf |= b << this.bitcnt;
      this.bitcnt += 8;
    }
    const out = this.bitbuf & ((1 << n) - 1);
    this.bitbuf >>>= n;
    this.bitcnt -= n;
    return out;
  }

  alignToByte(): void {
    const drop = this.bitcnt & 7;
    if (drop) this.readBits(drop);
  }

  readByte(): number {
    return this.readBits(8);
  }

  readUint16(): number {
    const lo = this.readByte();
    const hi = this.readByte();
    return lo | (hi << 8);
  }
}

type HuffmanTable = {
  decode(bits: BitReader): number;
};

function buildHuffman(codeLengths: number[], maxBits: number): HuffmanTable {
  // Canonical Huffman, build a fast table keyed by (code | (bitlen<<16)) in decode loop using incremental reading.
  const blCount = new Array(maxBits + 1).fill(0);
  for (const len of codeLengths) if (len) blCount[len] = (blCount[len] ?? 0) + 1;

  const nextCode = new Array(maxBits + 1).fill(0);
  let code = 0;
  for (let bits = 1; bits <= maxBits; bits++) {
    code = (code + (blCount[bits - 1] ?? 0)) << 1;
    nextCode[bits] = code;
  }

  const table = new Map<number, number>(); // key: (len<<16) | code
  for (let n = 0; n < codeLengths.length; n++) {
    const len = codeLengths[n] ?? 0;
    if (!len) continue;
    const c = nextCode[len] ?? 0;
    nextCode[len] = c + 1;
    table.set((len << 16) | c, n);
  }

  return {
    decode(bits): number {
      let code = 0;
      for (let len = 1; len <= maxBits; len++) {
        code |= bits.readBits(1) << (len - 1);
        // deflate codes are read LSB-first; reverse the code bits for canonical MSB-first table
        const rev = reverseBits(code, len);
        const sym = table.get((len << 16) | rev);
        if (sym !== undefined) return sym;
      }
      throw new PopplerError("invalid_pdf", "Invalid Huffman code");
    },
  };
}

function reverseBits(code: number, len: number): number {
  let out = 0;
  for (let i = 0; i < len; i++) {
    out = (out << 1) | (code & 1);
    code >>>= 1;
  }
  return out;
}

function fixedLitLenTable(): HuffmanTable {
  const lengths: number[] = [];
  for (let i = 0; i <= 287; i++) {
    if (i <= 143) lengths.push(8);
    else if (i <= 255) lengths.push(9);
    else if (i <= 279) lengths.push(7);
    else lengths.push(8);
  }
  return buildHuffman(lengths, 9);
}

function fixedDistTable(): HuffmanTable {
  const lengths: number[] = [];
  for (let i = 0; i < 32; i++) lengths.push(5);
  return buildHuffman(lengths, 5);
}

function readDynamicTables(bits: BitReader): { litLenTable: HuffmanTable; distTable: HuffmanTable } {
  const HLIT = bits.readBits(5) + 257;
  const HDIST = bits.readBits(5) + 1;
  const HCLEN = bits.readBits(4) + 4;

  const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  const codeLenLens = new Array(19).fill(0);
  for (let i = 0; i < HCLEN; i++) codeLenLens[order[i] ?? 0] = bits.readBits(3);

  const codeLenTable = buildHuffman(codeLenLens, 7);

  const lengths: number[] = [];
  while (lengths.length < HLIT + HDIST) {
    const sym = codeLenTable.decode(bits);
    if (sym <= 15) {
      lengths.push(sym);
      continue;
    }
    if (sym === 16) {
      const repeat = bits.readBits(2) + 3;
      const prev = lengths[lengths.length - 1] ?? 0;
      for (let i = 0; i < repeat; i++) lengths.push(prev);
      continue;
    }
    if (sym === 17) {
      const repeat = bits.readBits(3) + 3;
      for (let i = 0; i < repeat; i++) lengths.push(0);
      continue;
    }
    if (sym === 18) {
      const repeat = bits.readBits(7) + 11;
      for (let i = 0; i < repeat; i++) lengths.push(0);
      continue;
    }
    throw new PopplerError("invalid_pdf", "Invalid code-length symbol");
  }

  const litLenLens = lengths.slice(0, HLIT);
  const distLens = lengths.slice(HLIT, HLIT + HDIST);

  const litMax = Math.max(...litLenLens, 0);
  const distMax = Math.max(...distLens, 0);
  return {
    litLenTable: buildHuffman(litLenLens, Math.max(1, litMax)),
    distTable: buildHuffman(distLens, Math.max(1, distMax)),
  };
}

