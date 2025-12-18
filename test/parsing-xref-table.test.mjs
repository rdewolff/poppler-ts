import test from "node:test";
import assert from "node:assert/strict";

import { Document } from "../dist/index.js";
import { buildIncrementalXrefTablePdf, buildXrefTablePdf } from "./utils.mjs";

test("Document.load rejects non-PDF input", async () => {
  await assert.rejects(() => Document.load(new Uint8Array([1, 2, 3])), /(File too small|Missing PDF header)/);
});

test("Document.load parses xref-table PDF and page boxes", async () => {
  const pdf = buildXrefTablePdf({
    pages: [
      { mediaBox: [0, 0, 200, 100] },
      { mediaBox: [0, 0, 300, 400], cropBox: [0, 0, 30, 40], rotate: 90 },
    ],
  });

  const doc = await Document.load(pdf);
  assert.equal(doc.pageCount, 2);

  const p0 = doc.getPage(0);
  assert.deepEqual(p0.pageRect("media"), { x: 0, y: 0, width: 200, height: 100 });
  assert.deepEqual(p0.pageRect("crop"), { x: 0, y: 0, width: 200, height: 100 }); // falls back
  assert.equal(p0.rotation(), 0);

  const p1 = doc.getPage(1);
  assert.deepEqual(p1.pageRect("media"), { x: 0, y: 0, width: 300, height: 400 });
  assert.deepEqual(p1.pageRect("crop"), { x: 0, y: 0, width: 30, height: 40 });
  assert.equal(p1.rotation(), 90);
});

test("Document.load follows xref /Prev chain (incremental update)", async () => {
  const pdf = buildIncrementalXrefTablePdf({
    pages: [{ mediaBox: [0, 0, 200, 100] }],
  });
  const doc = await Document.load(pdf);
  assert.equal(doc.pageCount, 1);
  assert.deepEqual(doc.getPage(0).pageRect("media"), { x: 0, y: 0, width: 200, height: 100 });
});
