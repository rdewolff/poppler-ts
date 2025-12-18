import test from "node:test";
import assert from "node:assert/strict";

import { Document } from "../dist/index.js";
import { buildXrefStreamPdf } from "./utils.mjs";

test("Document.load parses xref-stream PDF", async () => {
  const pdf = buildXrefStreamPdf({ mediaBox: [0, 0, 123, 45], rotate: 270 });
  const doc = await Document.load(pdf);
  assert.equal(doc.pageCount, 1);
  const p0 = doc.getPage(0);
  assert.deepEqual(p0.pageRect("media"), { x: 0, y: 0, width: 123, height: 45 });
  assert.equal(p0.rotation(), 270);
});

