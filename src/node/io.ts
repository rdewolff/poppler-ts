import { Document } from "../document.js";
import type { LoadOptions } from "../types.js";

// Minimal module typings are provided in src/node-shims.d.ts (no @types/node dependency).
import { readFile, writeFile as writeFileNode } from "node:fs/promises";

export async function loadFromFile(path: string, options?: LoadOptions): Promise<Document> {
  const bytes = await readFile(path);
  return Document.load(bytes, options);
}

export async function writeFile(path: string, bytes: Uint8Array): Promise<void> {
  await writeFileNode(path, bytes);
}
