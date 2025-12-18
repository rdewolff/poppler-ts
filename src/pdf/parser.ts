import { PopplerError } from "../errors.js";
import { PdfLexer, type PdfToken } from "./lexer.js";
import { pdfHexString, pdfName, pdfRef, pdfStream, pdfString, type PdfDict, type PdfObject, type PdfStream } from "./primitives.js";

export function parseObject(lex: PdfLexer): PdfObject {
  const t = lex.next();
  return parseObjectFromToken(lex, t);
}

function parseObjectFromToken(lex: PdfLexer, t: PdfToken): PdfObject {
  switch (t.type) {
    case "eof":
      throw new PopplerError("invalid_pdf", "Unexpected EOF");
    case "start_dict":
      return parseDict(lex);
    case "start_array":
      return parseArray(lex);
    case "name":
      return pdfName(t.value);
    case "string":
      return pdfString(t.bytes);
    case "hex":
      return pdfHexString(t.bytes);
    case "number": {
      const t2 = lex.peekN(1);
      const t3 = lex.peekN(2);
      if (t2.type === "number" && t3.type === "keyword" && t3.value === "R") {
        const genTok = lex.next(); // t2
        if (genTok.type !== "number") throw new PopplerError("invalid_pdf", "Invalid reference generation");
        lex.next(); // t3
        return pdfRef(t.value | 0, genTok.value | 0);
      }
      return t.value;
    }
    case "keyword":
      if (t.value === "true") return true;
      if (t.value === "false") return false;
      if (t.value === "null") return null;
      throw new PopplerError("invalid_pdf", `Unexpected keyword in object position: ${t.value}`);
    case "end_array":
    case "end_dict":
      throw new PopplerError("invalid_pdf", `Unexpected token: ${t.type}`);
  }
}

function parseArray(lex: PdfLexer): PdfObject {
  const items: PdfObject[] = [];
  while (true) {
    const t = lex.peek();
    if (t.type === "end_array") {
      lex.next();
      return items;
    }
    items.push(parseObject(lex));
  }
}

function parseDict(lex: PdfLexer): PdfDict {
  const map = new Map<string, PdfObject>();
  while (true) {
    const t = lex.peek();
    if (t.type === "end_dict") {
      lex.next();
      return map;
    }
    const keyTok = lex.next();
    if (keyTok.type !== "name") throw new PopplerError("invalid_pdf", "Dictionary key is not a name");
    const value = parseObject(lex);
    map.set(keyTok.value, value);
  }
}

export function parseIndirectObjectAt(bytes: Uint8Array, offset: number): { obj: number; gen: number; value: PdfObject; end: number } {
  const lex = new PdfLexer(bytes, offset);
  const objTok = lex.next();
  const genTok = lex.next();
  const obj = objTok.type === "number" ? (objTok.value | 0) : NaN;
  const gen = genTok.type === "number" ? (genTok.value | 0) : NaN;
  if (!Number.isFinite(obj) || !Number.isFinite(gen)) throw new PopplerError("invalid_pdf", "Invalid indirect object header");
  const kw = lex.next();
  if (kw.type !== "keyword" || kw.value !== "obj") throw new PopplerError("invalid_pdf", "Missing 'obj'");
  const value = parseObject(lex);

  // stream?
  const maybeStream = lex.peek();
  if (maybeStream.type === "keyword" && maybeStream.value === "stream") {
    lex.next();
    lex.readEolAfterKeywordStream();
    const stream = parseStreamBody(bytes, lex, value);
    // expect endobj
    const endObjKw = lex.next();
    if (endObjKw.type !== "keyword" || endObjKw.value !== "endobj") throw new PopplerError("invalid_pdf", "Missing 'endobj'");
    return { obj, gen, value: stream, end: lex.pos };
  }

  const endObj = lex.next();
  if (endObj.type !== "keyword" || endObj.value !== "endobj") throw new PopplerError("invalid_pdf", "Missing 'endobj'");
  return { obj, gen, value, end: lex.pos };
}

function parseStreamBody(bytes: Uint8Array, lex: PdfLexer, dictObj: PdfObject): PdfStream {
  if (!(dictObj instanceof Map)) throw new PopplerError("invalid_pdf", "Stream missing dictionary");
  const lengthObj = dictObj.get("Length");
  let length: number | null = null;
  if (typeof lengthObj === "number" && Number.isFinite(lengthObj)) {
    length = lengthObj | 0;
  }

  const start = lex.pos;
  let data: Uint8Array;
  if (length !== null && length >= 0 && start + length <= bytes.length) {
    data = bytes.slice(start, start + length);
    lex.pos = start + length;
    // consume optional EOL
    if (bytes[lex.pos] === 0x0d && bytes[lex.pos + 1] === 0x0a) lex.pos += 2;
    else if (bytes[lex.pos] === 0x0a) lex.pos += 1;
  } else {
    // fallback: search for "\nendstream" / "\rendstream"
    const marker = ascii("endstream");
    const idx = indexOf(bytes, marker, start);
    if (idx < 0) throw new PopplerError("invalid_pdf", "Unterminated stream");
    // trim potential EOL before endstream
    let end = idx;
    if (bytes[end - 1] === 0x0a) end--;
    if (bytes[end - 1] === 0x0d) end--;
    data = bytes.slice(start, end);
    lex.pos = idx;
  }

  const endStreamKw = lex.next();
  if (endStreamKw.type !== "keyword" || endStreamKw.value !== "endstream") throw new PopplerError("invalid_pdf", "Missing 'endstream'");
  return pdfStream(dictObj, data);
}

function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function indexOf(hay: Uint8Array, needle: Uint8Array, from: number): number {
  outer: for (let i = from; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}
