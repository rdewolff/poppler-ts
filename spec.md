# poppler-ts (TypeScript): user-facing API + implementation plan

Goal: a dependency-free TypeScript PDF renderer focused on “PDF → images”, with an API inspired by Poppler’s `libpoppler-cpp` (`document`, `page`, `page_renderer`, `image`). It must run in browsers, Node.js, and other JS runtimes.

## Goals

- Render PDF pages to raster images (primary use-case).
- No external runtime dependencies (no npm deps); only TypeScript/JavaScript and platform built-ins.
- Portable: browser + Node + Deno/Bun-like runtimes (ESM-first).
- API familiarity: map closely to Poppler’s C++ wrapper where it makes sense, while staying idiomatic in JS.
- Deterministic output (given same input + options).

## Non-goals (initially)

- Full Poppler feature coverage (annotations, forms, JavaScript actions, etc.).
- Perfect fidelity with Poppler on all PDFs (we’ll phase in operators/features).
- Advanced printing / prepress workflows.
- “All formats” image encoding out of the box (we’ll start with raw pixels + a small set of encoders).

## Scope of Poppler compatibility

We mirror the rendering-centric slice of `libpoppler-cpp`:

- `document::load_from_*` → `Document.load(...)` (+ optional Node/Web helpers).
- `document::pages()` → `Document.pageCount`.
- `document::create_page(i)` → `Document.getPage(i)`.
- `page_renderer` settings (`paper_color`, render hints, line mode, image format).
- `page_renderer::render_page(...)` → `PageRenderer.renderPage(page, options?)`.
- `image` as “pixels + metadata”; saving/encoding is provided as helpers (not tied to filesystem).

Everything else (metadata, outlines, text extraction) can be added later without breaking this core.

---

## Proposed public API (v0)

Package name (working): `poppler-ts`

### Entry points

- `poppler-ts` (core; works everywhere)
- `poppler-ts/node` (optional convenience helpers for filesystem I/O)
- `poppler-ts/web` (optional convenience helpers for `fetch`/`Blob`)

### Core types

```ts
export type Rotation = 0 | 90 | 180 | 270;
export type PageBox = "media" | "crop" | "bleed" | "trim" | "art";

// 0xAARRGGBB (matches Poppler’s `argb` convention for paper_color)
export type Argb32 = number;

export type ImageFormat =
  | "mono1"   // 1bpp, packed MSB-first per byte
  | "gray8"   // 8bpp
  | "rgb24"   // 24bpp, RGB byte order, tightly packed
  | "rgba32"; // 32bpp, RGBA byte order, tightly packed (default)

export type RenderHints = number;
export const RenderHint: Readonly<{
  antialiasing: 1;
  textAntialiasing: 2;
  textHinting: 4;
}>;

export type LineMode = "default" | "solid" | "shape";

export type Rect = { x: number; y: number; width: number; height: number };

export type PdfBytes = Uint8Array;
export type LoadOptions = {
  ownerPassword?: string;
  userPassword?: string;
  signal?: AbortSignal;
};

export class PopplerError extends Error {
  readonly code:
    | "invalid_pdf"
    | "encrypted"
    | "bad_password"
    | "unsupported_feature"
    | "io"
    | "internal";
}
```

### `Document`

```ts
export class Document {
  static load(data: ArrayBuffer | Uint8Array, options?: LoadOptions): Promise<Document>;

  readonly pageCount: number;

  isEncrypted(): boolean;
  isLocked(): boolean;
  unlock(ownerPassword: string, userPassword: string): boolean;

  getPage(index: number): Page;

  // Optional, later (kept out of v0 surface unless trivial):
  // getTitle(): string | null;
  // getAuthor(): string | null;
  // metadataXml(): string | null;

  close(): void; // releases caches; pages become unusable
}
```

Notes:

- `load(...)` is async to support (future) streaming sources and to keep browser/worker usage flexible.
- `close()` is explicit because long-lived docs can hold caches (decoded streams, fonts, images).

### `Page`

```ts
export class Page {
  readonly index: number;

  label(): string | null;
  pageRect(box?: PageBox): Rect; // units: PDF points
  rotation(): Rotation;          // as stored in page dictionary

  // Convenience:
  render(options?: RenderPageOptions): Promise<RasterImage>;
}

export type RenderPageOptions = {
  dpi?: number;          // default 72
  dpiX?: number;         // overrides dpi
  dpiY?: number;         // overrides dpi
  rotate?: Rotation;     // default 0
  crop?: Rect;           // in output pixels (matches Poppler’s slice semantics)
  box?: PageBox;         // default "crop"
  background?: Argb32;   // default 0xFFFFFFFF (opaque white)
  format?: ImageFormat;  // default "rgba32"
  hints?: RenderHints;   // default 0
  lineMode?: LineMode;   // default "default"
  signal?: AbortSignal;
};
```

Notes:

- `pageRect()` returns a PDF-space rectangle in points (1/72 inch), matching Poppler’s `page_rect()`.
- Rendering uses DPI to map points → pixels.
- `crop` is defined in output pixels (like Poppler’s `render_page(..., x, y, w, h, ...)`) so the user can slice without doing their own scaling math.

### `PageRenderer`

```ts
export class PageRenderer {
  constructor(options?: {
    paperColor?: Argb32;
    hints?: RenderHints;
    format?: ImageFormat;
    lineMode?: LineMode;
  });

  paperColor(): Argb32;
  setPaperColor(color: Argb32): void;

  renderHints(): RenderHints;
  setRenderHint(hint: RenderHints, on?: boolean): void;
  setRenderHints(hints: RenderHints): void;

  imageFormat(): ImageFormat;
  setImageFormat(format: ImageFormat): void;

  lineMode(): LineMode;
  setLineMode(mode: LineMode): void;

  renderPage(page: Page, options?: RenderPageOptions): Promise<RasterImage>;

  static canRender(): boolean; // always true for poppler-ts core
}
```

### `RasterImage`

```ts
export class RasterImage {
  readonly width: number;
  readonly height: number;
  readonly format: ImageFormat;
  readonly bytesPerRow: number;
  readonly data: Uint8Array;

  isValid(): boolean;

  // Convenience conversions:
  toRgba32(): RasterImage; // converts/copies if needed
  toImageData?(): ImageData; // web-only (if global ImageData exists)
}
```

Encoding helpers (core, pure TS):

```ts
export function encodePng(image: RasterImage, opts?: { dpi?: number }): Uint8Array;
export function encodePpm(image: RasterImage): Uint8Array; // easy debug format
```

Filesystem/web helpers (not required for core rendering):

```ts
// poppler-ts/node
export async function loadFromFile(path: string, options?: LoadOptions): Promise<Document>;
export async function writeFile(path: string, bytes: Uint8Array): Promise<void>;

// poppler-ts/web
export async function loadFromUrl(url: string, options?: LoadOptions): Promise<Document>;
export function toBlob(bytes: Uint8Array, mime: string): Blob;
```

---

## Usage examples

### Render a page (browser or node)

```ts
import { Document, PageRenderer, RenderHint, encodePng } from "poppler-ts";

const doc = await Document.load(pdfBytes);
const page = doc.getPage(0);

const renderer = new PageRenderer();
renderer.setRenderHint(RenderHint.antialiasing, true);
renderer.setRenderHint(RenderHint.textAntialiasing, true);

const img = await renderer.renderPage(page, { dpi: 144, format: "rgba32" });
const png = encodePng(img);
```

### Node: load from file and write PNG

```ts
import { Document, encodePng } from "poppler-ts";
import { writeFile, loadFromFile } from "poppler-ts/node";

const doc = await loadFromFile("input.pdf");
const img = await doc.getPage(0).render({ dpi: 144 });
await writeFile("out.png", encodePng(img));
```

---

## Semantics & edge cases

- **Passwords**: keep Poppler’s “owner vs user password” shape in the API, but allow passing only `userPassword` for typical PDF usage.
- **Rotation**: `Page.rotation()` returns the PDF’s stored rotation; `render({ rotate })` applies an additional rotation.
- **Color**: `paperColor` is always 0xAARRGGBB; output `rgba32` is byte-ordered RGBA.
- **Cropping**: `crop` is applied after DPI scaling + rotation mapping (matching Poppler’s “slice in pixels” behavior).

## Error model

- Public methods throw `PopplerError` (sync) or reject with `PopplerError` (async).
- Prefer explicit error codes over string matching.
- “Unsupported” is not fatal to library integrity: it should fail the specific render/load request, not corrupt `Document` state.

---

## Implementation architecture (internal; supports the API)

High-level pipeline:

1. **PDF container**: tokenizer → parser → xref/trailer → object resolver.
2. **Stream decoding**: filter stack (Flate, ASCIIHex, ASCII85, RunLength; later LZW/DCT/JPX).
3. **Page model**: page tree + inherited attrs (`Resources`, `MediaBox`, `CropBox`, `Rotate`).
4. **Resource handling**: fonts, XObjects (images/forms), ExtGState, patterns, shadings.
5. **Interpreter**: execute content stream operators into drawing commands, maintaining graphics state stack.
6. **Rasterizer**: convert paths/text/images into pixels with blending, clipping, and hints.
7. **Output**: `RasterImage` + optional encoding helpers (PNG/PPM first).

Environment abstraction:

- No direct filesystem access in core.
- No DOM dependencies in core.
- Optional helpers in `node`/`web` entry points only.

---

## Milestones (implementation plan)

1. **Repo scaffolding**
   - ESM build + type declarations, exports map (`core`, `node`, `web`).
   - Minimal “load + count pages” with robust error handling.

2. **PDF parsing MVP**
   - Lexing/parsing of objects, xref tables/streams, basic stream handling.
   - FlateDecode (inflate) in pure TS (needed for most real PDFs).

3. **Page model MVP**
   - Page tree, boxes, rotation, resources dict resolution.

4. **Renderer v0 (no text)**
   - Graphics state, path construction, fill/stroke, basic transforms.
   - DeviceRGB/Gray, solid colors, simple clipping.
   - Output to `rgba32`.

5. **Images**
   - Inline images + image XObjects.
   - Decode common color spaces and masks (as feasible).

6. **Text v0**
   - Implement a minimal subset sufficient for many PDFs:
     - Type0 + ToUnicode support where present.
     - TrueType subset parsing enough to rasterize glyphs (incremental; heavy).
   - Start with a “best effort” text rendering approach; improve incrementally.

7. **Fidelity & features**
   - Transparency groups, blend modes, soft masks.
   - Patterns and shadings (incremental).
   - More filters (LZW, DCT, JPX) as needed.

8. **Encoding & ergonomics**
   - PNG encoder (pure TS) using our deflate implementation.
   - Optional JPEG encoder later (likely out of initial scope).

9. **Testing & conformance**
   - Golden rendering tests (small PDFs committed to repo).
   - Fuzz-style parser robustness tests (no crashes / hangs; bounded allocations).
   - Performance benchmarks for common operations.

---

## Open questions (to decide early)

- **Text rendering strategy**: implement font rasterization fully in TS vs. allow a pluggable “font backend” (still dependency-free, but user-provided).
- **JPX/DCT**: pure TS decoders are large; decide whether to support initially or gate behind optional platform features.
- **Streaming**: do we want incremental rendering/loading in v1, or stick to “load all bytes” first.
