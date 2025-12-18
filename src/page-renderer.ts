import type { Page } from "./page.js";
import { RasterImage } from "./raster-image.js";
import type { Argb32, ImageFormat, LineMode, RenderHints, RenderPageOptions } from "./types.js";

export class PageRenderer {
  #paperColor: Argb32;
  #hints: RenderHints;
  #format: ImageFormat;
  #lineMode: LineMode;

  constructor(options?: { paperColor?: Argb32; hints?: RenderHints; format?: ImageFormat; lineMode?: LineMode }) {
    this.#paperColor = options?.paperColor ?? 0xffffffff;
    this.#hints = options?.hints ?? 0;
    this.#format = options?.format ?? "rgba32";
    this.#lineMode = options?.lineMode ?? "default";
  }

  paperColor(): Argb32 {
    return this.#paperColor;
  }
  setPaperColor(color: Argb32): void {
    this.#paperColor = color >>> 0;
  }

  renderHints(): RenderHints {
    return this.#hints;
  }
  setRenderHint(hint: RenderHints, on = true): void {
    if (on) this.#hints |= hint;
    else this.#hints &= ~hint;
  }
  setRenderHints(hints: RenderHints): void {
    this.#hints = hints | 0;
  }

  imageFormat(): ImageFormat {
    return this.#format;
  }
  setImageFormat(format: ImageFormat): void {
    this.#format = format;
  }

  lineMode(): LineMode {
    return this.#lineMode;
  }
  setLineMode(mode: LineMode): void {
    this.#lineMode = mode;
  }

  async renderPage(page: Page, options?: RenderPageOptions): Promise<RasterImage> {
    options?.signal?.throwIfAborted();

    const doc = page._getDocument()._getPdf();
    const rect = doc.getPageRect(page.index, options?.box ?? "crop");
    const baseRotate = doc.getPageRotation(page.index);
    const extraRotate = options?.rotate ?? 0;
    const rotate = (((baseRotate + extraRotate) % 360) + 360) % 360;

    const dpiX = options?.dpiX ?? options?.dpi ?? 72;
    const dpiY = options?.dpiY ?? options?.dpi ?? 72;

    const scaleX = dpiX / 72;
    const scaleY = dpiY / 72;

    let baseWidth = Math.max(1, Math.round(rect.width * scaleX));
    let baseHeight = Math.max(1, Math.round(rect.height * scaleY));
    if (rotate === 90 || rotate === 270) [baseWidth, baseHeight] = [baseHeight, baseWidth];

    const crop = options?.crop;
    const width = crop ? Math.max(1, Math.round(crop.width)) : baseWidth;
    const height = crop ? Math.max(1, Math.round(crop.height)) : baseHeight;

    const format = options?.format ?? this.#format;
    const paper = options?.background ?? this.#paperColor;

    const { bytesPerRow, data } = allocImage(width, height, format);
    fillBackground(data, bytesPerRow, width, height, format, paper);

    // v0 renderer: only background + correct sizing (content stream rendering is future work).
    return new RasterImage({ width, height, format, bytesPerRow, data });
  }

  static canRender(): boolean {
    return true;
  }
}

function allocImage(width: number, height: number, format: ImageFormat): { bytesPerRow: number; data: Uint8Array } {
  switch (format) {
    case "mono1": {
      const bytesPerRow = (width + 7) >> 3;
      return { bytesPerRow, data: new Uint8Array(bytesPerRow * height) };
    }
    case "gray8": {
      const bytesPerRow = width;
      return { bytesPerRow, data: new Uint8Array(bytesPerRow * height) };
    }
    case "rgb24": {
      const bytesPerRow = width * 3;
      return { bytesPerRow, data: new Uint8Array(bytesPerRow * height) };
    }
    case "rgba32":
    default: {
      const bytesPerRow = width * 4;
      return { bytesPerRow, data: new Uint8Array(bytesPerRow * height) };
    }
  }
}

function fillBackground(data: Uint8Array, bytesPerRow: number, width: number, height: number, format: ImageFormat, argb: Argb32): void {
  const a = (argb >>> 24) & 0xff;
  const r = (argb >>> 16) & 0xff;
  const g = (argb >>> 8) & 0xff;
  const b = argb & 0xff;

  if (format === "rgba32") {
    for (let y = 0; y < height; y++) {
      let i = y * bytesPerRow;
      for (let x = 0; x < width; x++) {
        data[i++] = r;
        data[i++] = g;
        data[i++] = b;
        data[i++] = a;
      }
    }
    return;
  }

  if (format === "rgb24") {
    for (let y = 0; y < height; y++) {
      let i = y * bytesPerRow;
      for (let x = 0; x < width; x++) {
        data[i++] = r;
        data[i++] = g;
        data[i++] = b;
      }
    }
    return;
  }

  if (format === "gray8") {
    const yv = (r * 54 + g * 183 + b * 19) >> 8;
    data.fill(yv);
    return;
  }

  if (format === "mono1") {
    const yv = (r * 54 + g * 183 + b * 19) >> 8;
    const bit = yv >= 128 ? 1 : 0;
    data.fill(bit ? 0xff : 0x00);
  }
}
