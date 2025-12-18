import { Document, PageRenderer, encodePng, encodePpm } from "../dist/index.js";

const el = (id) => /** @type {any} */ (document.getElementById(id));

const fileEl = el("file");
const urlEl = el("url");
const loadUrlBtn = el("loadUrl");

const pageEl = el("page");
const dpiEl = el("dpi");
const boxEl = el("box");
const rotateEl = el("rotate");
const formatEl = el("format");
const bgEl = el("bg");

const renderBtn = el("render");
const metaEl = el("meta");
const errEl = el("err");

const canvas = /** @type {HTMLCanvasElement} */ (el("canvas"));
const ctx = canvas.getContext("2d", { willReadFrequently: true });

const downloadPngBtn = el("downloadPng");
const downloadPpmBtn = el("downloadPpm");
const lastDownload = el("lastDownload");

/** @type {Document|null} */
let doc = null;
/** @type {any} */
let lastImage = null;

function setError(e) {
  const msg = e instanceof Error ? (e.stack || e.message) : String(e);
  errEl.textContent = msg;
}

function clearError() {
  errEl.textContent = "";
}

function setMeta(text) {
  metaEl.textContent = text;
}

function parseArgbHex(s) {
  const clean = String(s ?? "").trim().replace(/^0x/i, "").replace(/[^0-9a-fA-F]/g, "");
  if (clean.length !== 8) throw new Error("Background must be 8 hex chars (AARRGGBB), e.g. FFFFFFFF");
  return Number.parseInt(clean, 16) >>> 0;
}

function enableActions(ok) {
  renderBtn.disabled = !ok;
  downloadPngBtn.disabled = !ok;
  downloadPpmBtn.disabled = !ok;
}

async function loadBytes(bytes) {
  clearError();
  setMeta("Loading…");
  enableActions(false);
  lastImage = null;

  doc?.close();
  doc = await Document.load(bytes);
  pageEl.max = String(Math.max(0, doc.pageCount - 1));

  setMeta(`Loaded.\nPages: ${doc.pageCount}`);
  enableActions(true);
}

fileEl.addEventListener("change", async () => {
  try {
    const f = fileEl.files?.[0];
    if (!f) return;
    const buf = await f.arrayBuffer();
    await loadBytes(new Uint8Array(buf));
  } catch (e) {
    setError(e);
    setMeta("");
  }
});

loadUrlBtn.addEventListener("click", async () => {
  try {
    clearError();
    const url = urlEl.value.trim();
    if (!url) throw new Error("Enter a URL first");
    setMeta("Fetching…");
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Fetch failed: ${res.status} ${res.statusText}`);
    const buf = await res.arrayBuffer();
    await loadBytes(new Uint8Array(buf));
  } catch (e) {
    setError(e);
    setMeta("");
  }
});

renderBtn.addEventListener("click", async () => {
  try {
    clearError();
    if (!doc) throw new Error("Load a PDF first");
    if (!ctx) throw new Error("2D canvas context is not available");

    const pageIndex = Number(pageEl.value);
    const dpi = Number(dpiEl.value);
    const box = boxEl.value;
    const rotate = Number(rotateEl.value);
    const format = formatEl.value;
    const background = parseArgbHex(bgEl.value);

    const page = doc.getPage(pageIndex);
    const rect = page.pageRect(box);
    const storedRot = page.rotation();

    const renderer = new PageRenderer({ format });
    const img = await renderer.renderPage(page, { dpi, box, rotate, background, format });
    lastImage = img;

    canvas.width = img.width;
    canvas.height = img.height;
    ctx.putImageData(img.toImageData(), 0, 0);

    setMeta(
      [
        `Pages: ${doc.pageCount}`,
        `Page: ${pageIndex}`,
        `PageRect(${box}) [points]: ${rect.width}×${rect.height}`,
        `Stored rotation: ${storedRot}`,
        `Render dpi: ${dpi}`,
        `Output: ${img.width}×${img.height} (${img.format})`,
      ].join("\n"),
    );
  } catch (e) {
    setError(e);
  }
});

function downloadBytes(bytes, filename, mime) {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  lastDownload.href = url;
  lastDownload.download = filename;
  lastDownload.style.display = "inline";
  lastDownload.textContent = filename;
  lastDownload.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

downloadPngBtn.addEventListener("click", async () => {
  try {
    clearError();
    if (!lastImage) throw new Error("Render first");
    const dpi = Number(dpiEl.value);
    const bytes = encodePng(lastImage, { dpi });
    downloadBytes(bytes, "page.png", "image/png");
  } catch (e) {
    setError(e);
  }
});

downloadPpmBtn.addEventListener("click", async () => {
  try {
    clearError();
    if (!lastImage) throw new Error("Render first");
    const bytes = encodePpm(lastImage);
    downloadBytes(bytes, "page.ppm", "image/x-portable-pixmap");
  } catch (e) {
    setError(e);
  }
});

