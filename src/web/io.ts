import { Document, type LoadOptions } from "../document.js";

export async function loadFromUrl(url: string, options?: LoadOptions): Promise<Document> {
  const res = await fetch(url, { signal: options?.signal });
  if (!res.ok) throw new Error(`Failed to fetch PDF: ${res.status} ${res.statusText}`);
  const buf = await res.arrayBuffer();
  return Document.load(new Uint8Array(buf), options);
}

export function toBlob(bytes: Uint8Array, mime: string): Blob {
  return new Blob([bytes], { type: mime });
}
