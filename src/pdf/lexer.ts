import { PopplerError } from "../errors.js";

export type PdfToken =
  | { type: "number"; value: number }
  | { type: "name"; value: string }
  | { type: "keyword"; value: string }
  | { type: "string"; bytes: Uint8Array }
  | { type: "hex"; bytes: Uint8Array }
  | { type: "start_dict" }
  | { type: "end_dict" }
  | { type: "start_array" }
  | { type: "end_array" }
  | { type: "eof" };

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);

function isWs(b: number | undefined): boolean {
  return b !== undefined && WS.has(b);
}

function isDelimiter(b: number | undefined): boolean {
  if (b === undefined) return true;
  // ()<>[]{}/%
  return b === 0x28 || b === 0x29 || b === 0x3c || b === 0x3e || b === 0x5b || b === 0x5d || b === 0x7b || b === 0x7d || b === 0x2f || b === 0x25;
}

function isDigit(b: number | undefined): boolean {
  return b !== undefined && b >= 0x30 && b <= 0x39;
}

function latin1(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end; i++) out += String.fromCharCode(bytes[i] ?? 0);
  return out;
}

export class PdfLexer {
  readonly bytes: Uint8Array;
  pos = 0;
  #buffer: PdfToken[] = [];

  constructor(bytes: Uint8Array, pos = 0) {
    this.bytes = bytes;
    this.pos = pos;
  }

  peek(): PdfToken {
    return this.peekN(1);
  }

  peekN(n: number): PdfToken {
    while (this.#buffer.length < n) this.#buffer.push(this.#readNext());
    return this.#buffer[n - 1] ?? { type: "eof" };
  }

  next(): PdfToken {
    const t = this.#buffer.shift();
    if (t) return t;
    return this.#readNext();
  }

  #readNext(): PdfToken {
    this.skipWsAndComments();
    const b = this.bytes[this.pos];
    if (b === undefined) return { type: "eof" };

    // dict
    if (b === 0x3c /* < */ && this.bytes[this.pos + 1] === 0x3c) {
      this.pos += 2;
      return { type: "start_dict" };
    }
    if (b === 0x3e /* > */ && this.bytes[this.pos + 1] === 0x3e) {
      this.pos += 2;
      return { type: "end_dict" };
    }

    // arrays
    if (b === 0x5b /* [ */) {
      this.pos++;
      return { type: "start_array" };
    }
    if (b === 0x5d /* ] */) {
      this.pos++;
      return { type: "end_array" };
    }

    // name
    if (b === 0x2f /* / */) {
      this.pos++;
      const start = this.pos;
      while (true) {
        const c = this.bytes[this.pos];
        if (isWs(c) || isDelimiter(c)) break;
        this.pos++;
      }
      const raw = latin1(this.bytes, start, this.pos);
      return { type: "name", value: decodeName(raw) };
    }

    // literal string
    if (b === 0x28 /* ( */) {
      const bytes = this.readLiteralString();
      return { type: "string", bytes };
    }

    // hex string
    if (b === 0x3c /* < */) {
      const bytes = this.readHexString();
      return { type: "hex", bytes };
    }

    // number
    if (b === 0x2b /* + */ || b === 0x2d /* - */ || b === 0x2e /* . */ || isDigit(b)) {
      const n = this.readNumber();
      return { type: "number", value: n };
    }

    // keyword/operator
    const start = this.pos;
    while (true) {
      const c = this.bytes[this.pos];
      if (isWs(c) || isDelimiter(c)) break;
      this.pos++;
    }
    if (this.pos === start) {
      throw new PopplerError("invalid_pdf", `Unexpected byte 0x${(b ?? 0).toString(16)} at ${this.pos}`);
    }
    return { type: "keyword", value: latin1(this.bytes, start, this.pos) };
  }

  skipWsAndComments(): void {
    while (true) {
      while (isWs(this.bytes[this.pos])) this.pos++;
      if (this.bytes[this.pos] !== 0x25 /* % */) return;
      while (true) {
        const b = this.bytes[this.pos++];
        if (b === undefined || b === 0x0a || b === 0x0d) break;
      }
    }
  }

  readEolAfterKeywordStream(): void {
    const b = this.bytes[this.pos];
    if (b === 0x0d && this.bytes[this.pos + 1] === 0x0a) {
      this.pos += 2;
      return;
    }
    if (b === 0x0a) {
      this.pos += 1;
    }
  }

  readLiteralString(): Uint8Array {
    const out: number[] = [];
    if (this.bytes[this.pos] !== 0x28) throw new PopplerError("invalid_pdf", "Expected '('");
    this.pos++;
    let depth = 1;
    while (true) {
      const b = this.bytes[this.pos++];
      if (b === undefined) throw new PopplerError("invalid_pdf", "Unterminated string");
      if (b === 0x28 /* ( */) {
        depth++;
        out.push(b);
        continue;
      }
      if (b === 0x29 /* ) */) {
        depth--;
        if (depth === 0) break;
        out.push(b);
        continue;
      }
      if (b === 0x5c /* \\ */) {
        const n = this.bytes[this.pos++];
        if (n === undefined) break;
        switch (n) {
          case 0x6e:
            out.push(0x0a);
            continue; // \n
          case 0x72:
            out.push(0x0d);
            continue; // \r
          case 0x74:
            out.push(0x09);
            continue; // \t
          case 0x62:
            out.push(0x08);
            continue; // \b
          case 0x66:
            out.push(0x0c);
            continue; // \f
          case 0x28:
          case 0x29:
          case 0x5c:
            out.push(n);
            continue;
          case 0x0d: {
            if (this.bytes[this.pos] === 0x0a) this.pos++;
            continue; // line continuation
          }
          case 0x0a:
            continue; // line continuation
          default: {
            // octal escape?
            if (n >= 0x30 && n <= 0x37) {
              let oct = n - 0x30;
              for (let k = 0; k < 2; k++) {
                const d = this.bytes[this.pos];
                if (d === undefined || d < 0x30 || d > 0x37) break;
                this.pos++;
                oct = (oct << 3) + (d - 0x30);
              }
              out.push(oct & 0xff);
              continue;
            }
            out.push(n);
            continue;
          }
        }
      }
      out.push(b);
    }
    return new Uint8Array(out);
  }

  readHexString(): Uint8Array {
    if (this.bytes[this.pos] !== 0x3c) throw new PopplerError("invalid_pdf", "Expected '<'");
    this.pos++;
    const nibbles: number[] = [];
    while (true) {
      const b = this.bytes[this.pos++];
      if (b === undefined) throw new PopplerError("invalid_pdf", "Unterminated hex string");
      if (b === 0x3e /* > */) break;
      if (isWs(b)) continue;
      const v = hexVal(b);
      if (v < 0) throw new PopplerError("invalid_pdf", "Invalid hex string");
      nibbles.push(v);
    }
    const out = new Uint8Array(Math.ceil(nibbles.length / 2));
    for (let i = 0; i < out.length; i++) {
      const hi = nibbles[i * 2] ?? 0;
      const lo = nibbles[i * 2 + 1] ?? 0;
      out[i] = (hi << 4) | lo;
    }
    return out;
  }

  readNumber(): number {
    const start = this.pos;
    let sawDot = false;
    while (true) {
      const b = this.bytes[this.pos];
      if (b === 0x2e /* . */) {
        if (sawDot) break;
        sawDot = true;
        this.pos++;
        continue;
      }
      if (b === 0x2b || b === 0x2d) {
        if (this.pos !== start) break;
        this.pos++;
        continue;
      }
      if (!isDigit(b)) break;
      this.pos++;
    }
    const s = latin1(this.bytes, start, this.pos);
    const n = Number(s);
    if (!Number.isFinite(n)) throw new PopplerError("invalid_pdf", `Invalid number: ${s}`);
    return n;
  }
}

function hexVal(b: number): number {
  if (b >= 0x30 && b <= 0x39) return b - 0x30;
  if (b >= 0x41 && b <= 0x46) return 10 + (b - 0x41);
  if (b >= 0x61 && b <= 0x66) return 10 + (b - 0x61);
  return -1;
}

function decodeName(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    if (ch === 0x23 /* # */ && i + 2 < raw.length) {
      const a = raw.charCodeAt(i + 1);
      const b = raw.charCodeAt(i + 2);
      const hi = hexVal(a);
      const lo = hexVal(b);
      if (hi >= 0 && lo >= 0) {
        out += String.fromCharCode((hi << 4) | lo);
        i += 2;
        continue;
      }
    }
    out += raw[i] ?? "";
  }
  return out;
}
