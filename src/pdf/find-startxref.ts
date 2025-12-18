import { PopplerError } from "../errors.js";

export function findStartXref(bytes: Uint8Array): number {
  const needle = ascii("startxref");
  const from = Math.max(0, bytes.length - 1024 * 64);
  for (let i = bytes.length - needle.length; i >= from; i--) {
    if (matches(bytes, needle, i)) {
      let p = i + needle.length;
      while (isWs(bytes[p])) p++;
      const start = p;
      while (isDigit(bytes[p])) p++;
      const num = Number(latin1(bytes, start, p));
      if (!Number.isFinite(num)) throw new PopplerError("invalid_pdf", "Invalid startxref value");
      return num | 0;
    }
  }
  throw new PopplerError("invalid_pdf", "Missing startxref");
}

function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function matches(hay: Uint8Array, needle: Uint8Array, at: number): boolean {
  for (let i = 0; i < needle.length; i++) if (hay[at + i] !== needle[i]) return false;
  return true;
}

function isWs(b: number | undefined): boolean {
  return b === 0x00 || b === 0x09 || b === 0x0a || b === 0x0c || b === 0x0d || b === 0x20;
}

function isDigit(b: number | undefined): boolean {
  return b !== undefined && b >= 0x30 && b <= 0x39;
}

function latin1(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end; i++) out += String.fromCharCode(bytes[i] ?? 0);
  return out;
}

