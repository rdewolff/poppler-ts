import { PopplerError } from "../errors.js";
import { PdfLexer } from "./lexer.js";
import { parseIndirectObjectAt, parseObject } from "./parser.js";
import { isArray, isDict, isName, isRef, isStream, type PdfDict, type PdfObject, type PdfRef, type PdfStream } from "./primitives.js";
import { decodeStream } from "./filters.js";

export type XrefEntry =
  | { type: 0; gen: number }
  | { type: 1; offset: number; gen: number }
  | { type: 2; objStm: number; index: number };

export type XrefResult = { xref: Map<number, XrefEntry>; trailer: PdfDict };

export function parseXref(bytes: Uint8Array, startXrefOffset: number): XrefResult {
  // Follow /Prev chain and merge older xref sections.
  const merged = new Map<number, XrefEntry>();
  let trailer: PdfDict | null = null;

  let offset: number | null = startXrefOffset;
  const seen = new Set<number>();

  while (offset !== null) {
    if (seen.has(offset)) throw new PopplerError("invalid_pdf", "XRef /Prev loop detected");
    seen.add(offset);

    const section = parseXrefSection(bytes, offset);
    if (!trailer) trailer = section.trailer; // keep latest trailer

    // Merge: latest wins, so only set entries not already present.
    for (const [obj, entry] of section.xref) {
      if (!merged.has(obj)) merged.set(obj, entry);
    }

    // Hybrid-reference: xref table trailer can point to an xref stream via /XRefStm.
    const xrefStmObj = section.trailer.get("XRefStm");
    if (typeof xrefStmObj === "number" && Number.isFinite(xrefStmObj) && xrefStmObj > 0) {
      const xrefStmSection = parseXrefSection(bytes, xrefStmObj | 0);
      for (const [obj, entry] of xrefStmSection.xref) {
        if (!merged.has(obj)) merged.set(obj, entry);
      }
    }

    const prevObj = section.trailer.get("Prev");
    offset = typeof prevObj === "number" && Number.isFinite(prevObj) && prevObj > 0 ? (prevObj | 0) : null;
  }

  if (!trailer) throw new PopplerError("invalid_pdf", "Missing xref");
  return { xref: merged, trailer };
}

function parseXrefSection(bytes: Uint8Array, startOffset: number): XrefResult {
  const lex = new PdfLexer(bytes, startOffset);
  const first = lex.next();
  if (first.type === "keyword" && first.value === "xref") {
    return parseXrefTable(bytes, lex);
  }
  // xref stream: startxref points at an indirect object
  const { value } = parseIndirectObjectAt(bytes, startOffset);
  if (!isStream(value)) throw new PopplerError("invalid_pdf", "startxref did not point to xref table or xref stream");
  return parseXrefStream(bytes, value);
}

function parseXrefTable(bytes: Uint8Array, lex: PdfLexer): XrefResult {
  const xref = new Map<number, XrefEntry>();
  while (true) {
    const t = lex.peek();
    if (t.type === "keyword" && t.value === "trailer") {
      lex.next();
      const trailerObj = parseObject(lex);
      if (!isDict(trailerObj)) throw new PopplerError("invalid_pdf", "Invalid trailer");
      return { xref, trailer: trailerObj };
    }
    const startTok = lex.next();
    const countTok = lex.next();
    if (startTok.type !== "number" || countTok.type !== "number") throw new PopplerError("invalid_pdf", "Invalid xref subsection");
    const start = startTok.value | 0;
    const count = countTok.value | 0;
    // xref entries are line-based; read as raw bytes from current position
    for (let i = 0; i < count; i++) {
      lex.skipWsAndComments();
      const line = readLine(bytes, lex);
      // "0000000000 65535 f"
      const off = Number(line.slice(0, 10));
      const gen = Number(line.slice(11, 16));
      const flag = line.slice(17, 18);
      const objNum = start + i;
      if (flag === "n") xref.set(objNum, { type: 1, offset: off, gen });
      else xref.set(objNum, { type: 0, gen });
    }
  }
}

function parseXrefStream(bytes: Uint8Array, xrefStream: PdfStream): XrefResult {
  const dict = xrefStream.dict;
  const sizeObj = dict.get("Size");
  const size = typeof sizeObj === "number" ? (sizeObj | 0) : 0;
  const wObj = dict.get("W");
  if (!isArray(wObj)) throw new PopplerError("invalid_pdf", "XRef stream missing /W");
  const W = wObj.map((n) => (typeof n === "number" ? (n | 0) : NaN));
  const w0 = W[0] ?? 0;
  const w1 = W[1] ?? 0;
  const w2 = W[2] ?? 0;
  if (![w0, w1, w2].every((x) => Number.isInteger(x) && x >= 0 && x <= 8)) throw new PopplerError("invalid_pdf", "Invalid /W");

  const indexObj = dict.get("Index");
  const indexPairs: number[] = [];
  if (!indexObj) indexPairs.push(0, size);
  else if (isArray(indexObj)) {
    for (const v of indexObj) {
      if (typeof v !== "number") throw new PopplerError("invalid_pdf", "Invalid /Index");
      indexPairs.push(v | 0);
    }
  } else {
    throw new PopplerError("invalid_pdf", "Invalid /Index");
  }
  if (indexPairs.length % 2 !== 0) throw new PopplerError("invalid_pdf", "Invalid /Index length");

  const xref = new Map<number, XrefEntry>();
  const decoded = decodeStream(xrefStream, (o) => o);

  let pos = 0;
  const entryLen = w0 + w1 + w2;
  for (let p = 0; p < indexPairs.length; p += 2) {
    const start = indexPairs[p] ?? 0;
    const count = indexPairs[p + 1] ?? 0;
    for (let i = 0; i < count; i++) {
      if (pos + entryLen > decoded.length) throw new PopplerError("invalid_pdf", "Truncated xref stream");
      const type = w0 ? readUInt(decoded, pos, w0) : 1;
      pos += w0;
      const f1 = w1 ? readUInt(decoded, pos, w1) : 0;
      pos += w1;
      const f2 = w2 ? readUInt(decoded, pos, w2) : 0;
      pos += w2;

      const objNum = start + i;
      if (type === 0) xref.set(objNum, { type: 0, gen: f2 });
      else if (type === 1) xref.set(objNum, { type: 1, offset: f1, gen: f2 });
      else if (type === 2) xref.set(objNum, { type: 2, objStm: f1, index: f2 });
    }
  }

  // XRef stream dict doubles as trailer (Root, Encrypt, Info, ID, Prev,...)
  return { xref, trailer: dict };
}

function readUInt(buf: Uint8Array, pos: number, len: number): number {
  let n = 0;
  for (let i = 0; i < len; i++) n = (n << 8) | (buf[pos + i] ?? 0);
  return n >>> 0;
}

function readLine(bytes: Uint8Array, lex: PdfLexer): string {
  const start = lex.pos;
  while (true) {
    const b = bytes[lex.pos++];
    if (b === undefined) break;
    if (b === 0x0a) break;
    if (b === 0x0d) {
      if (bytes[lex.pos] === 0x0a) lex.pos++;
      break;
    }
  }
  let out = "";
  for (let i = start; i < lex.pos; i++) {
    const b = bytes[i];
    if (b === 0x0a || b === 0x0d || b === undefined) break;
    out += String.fromCharCode(b);
  }
  return out;
}

export function getTrailerRef(trailer: PdfDict, key: string): PdfRef {
  const v = trailer.get(key);
  if (!isRef(v)) throw new PopplerError("invalid_pdf", `Trailer missing /${key}`);
  return v;
}
