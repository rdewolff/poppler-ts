import { PopplerError } from "../errors.js";
import type { PageBox, Rect, Rotation } from "../types.js";
import { decodeStream } from "./filters.js";
import { findStartXref } from "./find-startxref.js";
import { PdfLexer } from "./lexer.js";
import { parseIndirectObjectAt, parseObject } from "./parser.js";
import { isArray, isDict, isName, isRef, isStream, type PdfDict, type PdfObject, type PdfRef } from "./primitives.js";
import { getTrailerRef, parseXref, type XrefEntry } from "./xref.js";

type PageBoxes = {
  mediaBox: Rect | undefined;
  cropBox: Rect | undefined;
  bleedBox: Rect | undefined;
  trimBox: Rect | undefined;
  artBox: Rect | undefined;
};

type PageInfo = PageBoxes & { ref: PdfRef; rotate: Rotation };

export class PdfDocument {
  static parse(bytes: Uint8Array, opts?: { signal?: AbortSignal }): PdfDocument {
    opts?.signal?.throwIfAborted();
    if (bytes.length < 8) throw new PopplerError("invalid_pdf", "File too small");
    const header = asciiSlice(bytes, 0, 8);
    if (!header.startsWith("%PDF-")) throw new PopplerError("invalid_pdf", "Missing PDF header");

    const startXref = findStartXref(bytes);
    const { xref, trailer } = parseXref(bytes, startXref);
    const rootRef = getTrailerRef(trailer, "Root");
    const isEncrypted = trailer.has("Encrypt");

    const doc = new PdfDocument(bytes, xref, trailer, rootRef, isEncrypted);
    doc.#buildPageIndex(opts?.signal);
    return doc;
  }

  readonly #bytes: Uint8Array;
  readonly #xref: Map<number, XrefEntry>;
  readonly #trailer: PdfDict;
  readonly #rootRef: PdfRef;
  readonly #objectCache = new Map<string, PdfObject>();
  readonly #objStmCache = new Map<number, Map<number, PdfObject>>();

  readonly isEncrypted: boolean;
  pageCount = 0;
  #pages: PageInfo[] = [];

  private constructor(bytes: Uint8Array, xref: Map<number, XrefEntry>, trailer: PdfDict, rootRef: PdfRef, isEncrypted: boolean) {
    this.#bytes = bytes;
    this.#xref = xref;
    this.#trailer = trailer;
    this.#rootRef = rootRef;
    this.isEncrypted = isEncrypted;
  }

  close(): void {
    this.#objectCache.clear();
    this.#objStmCache.clear();
    this.#pages = [];
    this.pageCount = 0;
  }

  getPageRect(pageIndex: number, box: PageBox): Rect {
    const p = this.#pages[pageIndex];
    if (!p) throw new RangeError(`Page index out of range: ${pageIndex}`);
    const rect =
      (box === "media" ? p.mediaBox : null) ??
      (box === "crop" ? p.cropBox : null) ??
      (box === "bleed" ? p.bleedBox : null) ??
      (box === "trim" ? p.trimBox : null) ??
      (box === "art" ? p.artBox : null) ??
      p.cropBox ??
      p.mediaBox;
    if (!rect) throw new PopplerError("invalid_pdf", "Page is missing MediaBox/CropBox");
    return rect;
  }

  getPageRotation(pageIndex: number): Rotation {
    const p = this.#pages[pageIndex];
    if (!p) throw new RangeError(`Page index out of range: ${pageIndex}`);
    return p.rotate;
  }

  resolve(obj: PdfObject): PdfObject {
    if (!isRef(obj)) return obj;
    return this.getObject(obj.obj, obj.gen);
  }

  resolveMaybe(obj: PdfObject | undefined): PdfObject | undefined {
    if (obj === undefined) return undefined;
    return this.resolve(obj);
  }

  getObject(obj: number, gen: number): PdfObject {
    const key = `${obj} ${gen}`;
    const cached = this.#objectCache.get(key);
    if (cached !== undefined) return cached;

    const entry = this.#xref.get(obj);
    if (!entry) throw new PopplerError("invalid_pdf", `Missing xref entry for object ${obj}`);
    if (entry.type === 0) throw new PopplerError("invalid_pdf", `Object ${obj} is free`);

    if (entry.type === 1) {
      const parsed = parseIndirectObjectAt(this.#bytes, entry.offset);
      if (parsed.obj !== obj) throw new PopplerError("invalid_pdf", `XRef mismatch for object ${obj}`);
      this.#objectCache.set(key, parsed.value);
      return parsed.value;
    }

    // object in object stream
    const os = this.#loadObjectStream(entry.objStm);
    const value = os.get(obj);
    if (value === undefined) throw new PopplerError("invalid_pdf", `Missing object ${obj} in object stream ${entry.objStm}`);
    this.#objectCache.set(key, value);
    return value;
  }

  #loadObjectStream(objStmNum: number): Map<number, PdfObject> {
    const cached = this.#objStmCache.get(objStmNum);
    if (cached) return cached;

    const stmObj = this.getObject(objStmNum, 0);
    if (!isStream(stmObj)) throw new PopplerError("invalid_pdf", "ObjStm is not a stream");
    const dict = stmObj.dict;
    const nObj = dict.get("N");
    const firstObj = dict.get("First");
    const n = typeof nObj === "number" ? (nObj | 0) : NaN;
    const first = typeof firstObj === "number" ? (firstObj | 0) : NaN;
    if (!Number.isFinite(n) || !Number.isFinite(first) || n < 0 || first < 0) throw new PopplerError("invalid_pdf", "Invalid ObjStm dictionary");

    const decoded = decodeStream(stmObj, (o) => this.resolve(o));
    const header = asciiSlice(decoded, 0, first);
    const nums = header.trim().split(/\s+/).map((s) => Number(s));
    if (nums.length < n * 2) throw new PopplerError("invalid_pdf", "Invalid ObjStm header");

    const objMap = new Map<number, PdfObject>();
    for (let i = 0; i < n; i++) {
      const objNum = nums[i * 2] ?? NaN;
      const relOff = nums[i * 2 + 1] ?? NaN;
      if (!Number.isFinite(objNum) || !Number.isFinite(relOff)) continue;
      const start = first + (relOff | 0);
      const endRel = i + 1 < n ? (nums[(i + 1) * 2 + 1] ?? decoded.length - first) : decoded.length - first;
      const end = first + (endRel | 0);
      const slice = decoded.subarray(start, Math.min(end, decoded.length));
      const value = parseLooseObject(slice);
      objMap.set(objNum | 0, value);
    }

    this.#objStmCache.set(objStmNum, objMap);
    return objMap;
  }

  #buildPageIndex(signal?: AbortSignal): void {
    signal?.throwIfAborted();
    const catalog = this.resolve(this.#rootRef);
    if (!isDict(catalog)) throw new PopplerError("invalid_pdf", "Root is not a dictionary");
    const pagesRef = catalog.get("Pages");
    if (!isRef(pagesRef)) throw new PopplerError("invalid_pdf", "Catalog missing /Pages");
    const pagesObj = this.resolve(pagesRef);
    if (!isDict(pagesObj)) throw new PopplerError("invalid_pdf", "/Pages is not a dictionary");

    const pages: PageInfo[] = [];
    walkPageTree(this, pagesRef, {
      mediaBox: rectFromBox(this.resolveMaybe(pagesObj.get("MediaBox"))),
      cropBox: rectFromBox(this.resolveMaybe(pagesObj.get("CropBox"))),
      bleedBox: rectFromBox(this.resolveMaybe(pagesObj.get("BleedBox"))),
      trimBox: rectFromBox(this.resolveMaybe(pagesObj.get("TrimBox"))),
      artBox: rectFromBox(this.resolveMaybe(pagesObj.get("ArtBox"))),
      rotate: normalizeRotation(this.resolveMaybe(pagesObj.get("Rotate"))) ?? 0,
    }, pages, signal);

    this.#pages = pages;
    this.pageCount = pages.length;
  }
}

function walkPageTree(
  doc: PdfDocument,
  nodeRef: PdfRef,
  inherited: PageBoxes & { rotate: Rotation },
  out: PageInfo[],
  signal?: AbortSignal,
): void {
  signal?.throwIfAborted();
  const nodeObj = doc.resolve(nodeRef);
  if (!isDict(nodeObj)) throw new PopplerError("invalid_pdf", "Page tree node is not a dictionary");
  const typeObj = doc.resolveMaybe(nodeObj.get("Type"));
  const typeName = isName(typeObj) ? typeObj.value : null;

  const merged: PageBoxes & { rotate: Rotation } = {
    mediaBox: rectFromBox(doc.resolveMaybe(nodeObj.get("MediaBox"))) ?? inherited.mediaBox,
    cropBox: rectFromBox(doc.resolveMaybe(nodeObj.get("CropBox"))) ?? inherited.cropBox,
    bleedBox: rectFromBox(doc.resolveMaybe(nodeObj.get("BleedBox"))) ?? inherited.bleedBox,
    trimBox: rectFromBox(doc.resolveMaybe(nodeObj.get("TrimBox"))) ?? inherited.trimBox,
    artBox: rectFromBox(doc.resolveMaybe(nodeObj.get("ArtBox"))) ?? inherited.artBox,
    rotate: normalizeRotation(doc.resolveMaybe(nodeObj.get("Rotate"))) ?? inherited.rotate,
  };

  if (typeName === "Page") {
    out.push({ ref: nodeRef, ...merged, rotate: merged.rotate ?? 0 });
    return;
  }

  // treat anything else as /Pages
  const kidsObj = doc.resolveMaybe(nodeObj.get("Kids"));
  if (!isArray(kidsObj)) throw new PopplerError("invalid_pdf", "Pages node missing /Kids");
  for (const kid of kidsObj) {
    if (!isRef(kid)) continue;
    walkPageTree(doc, kid, merged, out, signal);
  }
}

function rectFromBox(obj: PdfObject | undefined): Rect | undefined {
  if (!isArray(obj) || obj.length !== 4) return undefined;
  const x0 = obj[0];
  const y0 = obj[1];
  const x1 = obj[2];
  const y1 = obj[3];
  if (typeof x0 !== "number" || !Number.isFinite(x0)) return undefined;
  if (typeof y0 !== "number" || !Number.isFinite(y0)) return undefined;
  if (typeof x1 !== "number" || !Number.isFinite(x1)) return undefined;
  if (typeof y1 !== "number" || !Number.isFinite(y1)) return undefined;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function normalizeRotation(obj: PdfObject | undefined): Rotation | undefined {
  if (typeof obj !== "number" || !Number.isFinite(obj)) return undefined;
  const r = ((obj % 360) + 360) % 360;
  if (r === 0 || r === 90 || r === 180 || r === 270) return r as Rotation;
  return 0;
}

function parseLooseObject(bytes: Uint8Array): PdfObject {
  // Minimal: object streams contain a sequence of "regular objects" without the indirect wrapper.
  // We reuse the main lexer/parser but only parse the first object in the slice.
  const lex = new PdfLexer(bytes, 0);
  return parseObject(lex);
}

function asciiSlice(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end; i++) {
    const b = bytes[i];
    if (b === undefined) break;
    out += String.fromCharCode(b);
  }
  return out;
}
