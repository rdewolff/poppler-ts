import assert from "node:assert/strict";
import zlib from "node:zlib";

export function ascii(s) {
  return Buffer.from(s, "binary");
}

export function pad10(n) {
  return String(n).padStart(10, "0");
}

export function pad5(n) {
  return String(n).padStart(5, "0");
}

export function buildXrefTablePdf({ pages }) {
  // Minimal, classic xref table PDF.
  // pages: [{ mediaBox, cropBox?, rotate? }, ...]
  assert.ok(Array.isArray(pages) && pages.length > 0);

  const objects = [];

  const addObj = (n, body) => {
    objects[n] = `${n} 0 obj\n${body}\nendobj\n`;
  };

  // 1: catalog
  addObj(1, `<< /Type /Catalog /Pages 2 0 R >>`);

  // 2: pages
  const kids = pages.map((_, i) => `${3 + i} 0 R`).join(" ");
  addObj(2, `<< /Type /Pages /Kids [ ${kids} ] /Count ${pages.length} >>`);

  // 3..: page objects (no content needed for our current renderer)
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const mb = p.mediaBox ?? [0, 0, 200, 100];
    const cb = p.cropBox;
    const rot = p.rotate;
    addObj(
      3 + i,
      [
        `<< /Type /Page /Parent 2 0 R`,
        `/MediaBox [${mb.join(" ")}]`,
        cb ? `/CropBox [${cb.join(" ")}]` : ``,
        rot !== undefined ? `/Rotate ${rot}` : ``,
        `>>`,
      ]
        .filter(Boolean)
        .join(" "),
    );
  }

  let out = "%PDF-1.4\n";
  const offsets = [];
  offsets[0] = 0;
  for (let n = 1; n < objects.length; n++) {
    offsets[n] = Buffer.byteLength(out, "binary");
    out += objects[n];
  }

  const xrefOffset = Buffer.byteLength(out, "binary");
  out += "xref\n";
  out += `0 ${objects.length}\n`;
  out += `0000000000 65535 f \n`;
  for (let n = 1; n < objects.length; n++) {
    out += `${pad10(offsets[n])} ${pad5(0)} n \n`;
  }
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, "binary");
}

export function buildIncrementalXrefTablePdf({ pages }) {
  const base = buildXrefTablePdf({ pages });
  const s = base.toString("binary");
  const m = s.match(/startxref\n(\d+)\n%%EOF\n?$/);
  assert.ok(m, "base PDF missing startxref");
  const prev = Number(m[1]);
  assert.ok(Number.isFinite(prev));

  // Determine /Size from the base xref section: it's the first xref "0 N".
  const sizeMatch = s.match(/xref\n0\s+(\d+)\n/);
  assert.ok(sizeMatch, "base PDF missing xref size");
  const size = Number(sizeMatch[1]);
  assert.ok(Number.isFinite(size));

  let out = s;
  const newXrefOffset = Buffer.byteLength(out, "binary");
  out += "xref\n";
  out += "0 1\n";
  out += "0000000000 65535 f \n";
  out += `trailer\n<< /Size ${size} /Root 1 0 R /Prev ${prev} >>\n`;
  out += `startxref\n${newXrefOffset}\n%%EOF\n`;
  return Buffer.from(out, "binary");
}

export function buildXrefStreamPdf({ mediaBox = [0, 0, 200, 100], rotate, flate = true } = {}) {
  // Minimal PDF with xref stream as the only xref.
  const objects = new Map();
  const addObj = (n, body) => {
    objects.set(n, `${n} 0 obj\n${body}\nendobj\n`);
  };

  addObj(1, `<< /Type /Catalog /Pages 2 0 R >>`);
  addObj(2, `<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [${mediaBox.join(" ")}] ${rotate !== undefined ? `/Rotate ${rotate}` : ""} >>`);
  addObj(3, `<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>`);
  addObj(4, `<< /Length 0 >>\nstream\n\nendstream`);

  let out = "%PDF-1.5\n";
  const offsets = new Map();
  offsets.set(0, 0);
  for (const n of [1, 2, 3, 4]) {
    offsets.set(n, Buffer.byteLength(out, "binary"));
    out += objects.get(n);
  }

  const xrefObjNum = 5;
  const xrefOffset = Buffer.byteLength(out, "binary");

  const size = 6; // objects 0..5
  const W = [1, 4, 2];
  const entryLen = W[0] + W[1] + W[2];
  const xrefData = Buffer.alloc(size * entryLen);

  const writeEntry = (objNum, type, field1, field2) => {
    const base = objNum * entryLen;
    xrefData[base + 0] = type & 0xff;
    xrefData.writeUInt32BE(field1 >>> 0, base + 1);
    xrefData.writeUInt16BE(field2 & 0xffff, base + 5);
  };

  writeEntry(0, 0, 0, 65535);
  for (const n of [1, 2, 3, 4]) writeEntry(n, 1, offsets.get(n), 0);
  writeEntry(5, 1, xrefOffset, 0);

  const streamData = flate ? zlib.deflateSync(xrefData) : xrefData;
  const xrefDict = `<< /Type /XRef /Size ${size} /Root 1 0 R /W [${W.join(" ")}] ${flate ? "/Filter /FlateDecode " : ""}/Length ${streamData.length} >>`;
  const xrefObj =
    `${xrefObjNum} 0 obj\n` +
    `${xrefDict}\n` +
    `stream\n` +
    streamData.toString("binary") +
    `\nendstream\nendobj\n`;

  out += xrefObj;
  out += `startxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, "binary");
}

export function parsePngIhdr(pngBytes) {
  const b = Buffer.from(pngBytes);
  assert.equal(b.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  let pos = 8;
  while (pos + 8 <= b.length) {
    const len = b.readUInt32BE(pos);
    const type = b.subarray(pos + 4, pos + 8).toString("ascii");
    const data = b.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      return {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
      };
    }
    pos += 12 + len;
  }
  throw new Error("IHDR not found");
}
