import test from "node:test";
import assert from "node:assert/strict";

import { Document, PageRenderer, RasterImage, encodePng, encodePpm } from "../dist/index.js";
import { buildXrefTablePdf, parsePngIhdr } from "./utils.mjs";

test("PageRenderer sizes output using DPI and rotation", async () => {
  const pdf = buildXrefTablePdf({ pages: [{ mediaBox: [0, 0, 200, 100], rotate: 90 }] });
  const doc = await Document.load(pdf);
  const page = doc.getPage(0);

  const renderer = new PageRenderer();
  const img = await renderer.renderPage(page, { dpi: 72 });
  // 200x100 points at 72dpi; rotated 90 => 100x200
  assert.equal(img.width, 100);
  assert.equal(img.height, 200);
});

test("PageRenderer fills background color in rgba32", async () => {
  const pdf = buildXrefTablePdf({ pages: [{ mediaBox: [0, 0, 2, 1] }] });
  const doc = await Document.load(pdf);
  const page = doc.getPage(0);

  const renderer = new PageRenderer({ format: "rgba32" });
  const img = await renderer.renderPage(page, { dpi: 72, background: 0xff112233 });
  assert.equal(img.format, "rgba32");
  assert.equal(img.data[0], 0x11);
  assert.equal(img.data[1], 0x22);
  assert.equal(img.data[2], 0x33);
  assert.equal(img.data[3], 0xff);
});

test("encodePng writes a valid header + IHDR dimensions", async () => {
  const img = new RasterImage({
    width: 3,
    height: 2,
    format: "rgba32",
    bytesPerRow: 12,
    data: new Uint8Array(24).fill(0xaa),
  });
  const png = encodePng(img, { dpi: 144 });
  const ihdr = parsePngIhdr(png);
  assert.equal(ihdr.width, 3);
  assert.equal(ihdr.height, 2);
  assert.equal(ihdr.bitDepth, 8);
  assert.equal(ihdr.colorType, 6);
});

test("encodePpm produces P6 for RGB/RGBA and P5 for Gray", async () => {
  const rgb = new RasterImage({
    width: 1,
    height: 1,
    format: "rgb24",
    bytesPerRow: 3,
    data: new Uint8Array([1, 2, 3]),
  });
  assert.ok(Buffer.from(encodePpm(rgb)).subarray(0, 2).toString("ascii") === "P6");

  const gray = new RasterImage({
    width: 1,
    height: 1,
    format: "gray8",
    bytesPerRow: 1,
    data: new Uint8Array([7]),
  });
  assert.ok(Buffer.from(encodePpm(gray)).subarray(0, 2).toString("ascii") === "P5");
});

