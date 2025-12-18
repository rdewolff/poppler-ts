import type { ImageFormat } from "./types.js";

export class RasterImage {
  readonly width: number;
  readonly height: number;
  readonly format: ImageFormat;
  readonly bytesPerRow: number;
  readonly data: Uint8Array;

  constructor(opts: { width: number; height: number; format: ImageFormat; bytesPerRow: number; data: Uint8Array }) {
    this.width = opts.width;
    this.height = opts.height;
    this.format = opts.format;
    this.bytesPerRow = opts.bytesPerRow;
    this.data = opts.data;
  }

  isValid(): boolean {
    return this.width > 0 && this.height > 0 && this.bytesPerRow > 0 && this.data.byteLength >= this.bytesPerRow * this.height;
  }

  toRgba32(): RasterImage {
    if (this.format === "rgba32") return this;
    const out = new Uint8Array(this.width * this.height * 4);

    if (this.format === "rgb24") {
      for (let y = 0; y < this.height; y++) {
        const srcRow = y * this.bytesPerRow;
        const dstRow = y * this.width * 4;
        for (let x = 0; x < this.width; x++) {
          const si = srcRow + x * 3;
          const di = dstRow + x * 4;
          out[di + 0] = this.data[si + 0] ?? 0;
          out[di + 1] = this.data[si + 1] ?? 0;
          out[di + 2] = this.data[si + 2] ?? 0;
          out[di + 3] = 255;
        }
      }
      return new RasterImage({ width: this.width, height: this.height, format: "rgba32", bytesPerRow: this.width * 4, data: out });
    }

    if (this.format === "gray8") {
      for (let y = 0; y < this.height; y++) {
        const srcRow = y * this.bytesPerRow;
        const dstRow = y * this.width * 4;
        for (let x = 0; x < this.width; x++) {
          const g = this.data[srcRow + x] ?? 0;
          const di = dstRow + x * 4;
          out[di + 0] = g;
          out[di + 1] = g;
          out[di + 2] = g;
          out[di + 3] = 255;
        }
      }
      return new RasterImage({ width: this.width, height: this.height, format: "rgba32", bytesPerRow: this.width * 4, data: out });
    }

    if (this.format === "mono1") {
      for (let y = 0; y < this.height; y++) {
        const srcRow = y * this.bytesPerRow;
        const dstRow = y * this.width * 4;
        for (let x = 0; x < this.width; x++) {
          const byte = this.data[srcRow + (x >> 3)] ?? 0;
          const bit = (byte >> (7 - (x & 7))) & 1;
          const g = bit ? 255 : 0;
          const di = dstRow + x * 4;
          out[di + 0] = g;
          out[di + 1] = g;
          out[di + 2] = g;
          out[di + 3] = 255;
        }
      }
      return new RasterImage({ width: this.width, height: this.height, format: "rgba32", bytesPerRow: this.width * 4, data: out });
    }

    return new RasterImage({ width: 0, height: 0, format: "rgba32", bytesPerRow: 0, data: new Uint8Array() });
  }

  toImageData(): ImageData {
    const rgba = this.toRgba32();
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (typeof ImageData === "undefined") {
      throw new Error("ImageData is not available in this environment");
    }
    return new ImageData(new Uint8ClampedArray(rgba.data.buffer, rgba.data.byteOffset, rgba.data.byteLength), rgba.width, rgba.height);
  }
}

