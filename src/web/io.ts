import { Document } from "../document.js";
import type { LoadOptions } from "../types.js";

export async function loadFromUrl(url: string, options?: LoadOptions): Promise<Document> {
  const res = await fetch(url, options?.signal ? { signal: options.signal } : undefined);
  if (!res.ok) throw new Error(`Failed to fetch PDF: ${res.status} ${res.statusText}`);
  const buf = await res.arrayBuffer();
  return Document.load(new Uint8Array(buf), options);
}

export function toBlob(bytes: Uint8Array, mime: string): Blob {
  // TS libdefs are conservative about ArrayBufferLike vs ArrayBuffer; force an ArrayBuffer copy.
  const ab = bytes.slice().buffer as ArrayBuffer;
  return new Blob([ab], { type: mime });
}
