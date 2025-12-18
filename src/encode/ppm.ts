import { PopplerError } from "../errors.js";
import { RasterImage } from "../raster-image.js";

export function encodePpm(image: RasterImage): Uint8Array {
  if (!image.isValid()) throw new PopplerError("internal", "Invalid image");

  const { width, height } = image;
  if (image.format === "gray8" || image.format === "mono1") {
    const header = ascii(`P5\n${width} ${height}\n255\n`);
    const pixels = image.format === "gray8" ? copyPixels(image) : image.toRgba32().data; // will be treated below if needed
    if (image.format === "gray8") return concat(header, pixels);

    // mono1: convert to gray8 explicitly
    const gray = new Uint8Array(width * height);
    const mono = image.data;
    for (let y = 0; y < height; y++) {
      const srcRow = y * image.bytesPerRow;
      const dstRow = y * width;
      for (let x = 0; x < width; x++) {
        const byte = mono[srcRow + (x >> 3)] ?? 0;
        const bit = (byte >> (7 - (x & 7))) & 1;
        gray[dstRow + x] = bit ? 255 : 0;
      }
    }
    return concat(header, gray);
  }

  if (image.format === "rgb24" || image.format === "rgba32") {
    const header = ascii(`P6\n${width} ${height}\n255\n`);
    const rgb = new Uint8Array(width * height * 3);
    if (image.format === "rgb24") {
      for (let y = 0; y < height; y++) {
        rgb.set(image.data.subarray(y * image.bytesPerRow, y * image.bytesPerRow + width * 3), y * width * 3);
      }
      return concat(header, rgb);
    }

    // rgba32 -> rgb
    const rgba = image.data;
    for (let y = 0; y < height; y++) {
      const srcRow = y * image.bytesPerRow;
      const dstRow = y * width * 3;
      for (let x = 0; x < width; x++) {
        const si = srcRow + x * 4;
        const di = dstRow + x * 3;
        rgb[di + 0] = rgba[si + 0] ?? 0;
        rgb[di + 1] = rgba[si + 1] ?? 0;
        rgb[di + 2] = rgba[si + 2] ?? 0;
      }
    }
    return concat(header, rgb);
  }

  throw new PopplerError("unsupported_feature", `Unsupported PPM input format: ${image.format}`);
}

function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function copyPixels(img: RasterImage): Uint8Array {
  if (img.bytesPerRow === img.width) return img.data.slice(0, img.width * img.height);
  const out = new Uint8Array(img.width * img.height);
  for (let y = 0; y < img.height; y++) {
    out.set(img.data.subarray(y * img.bytesPerRow, y * img.bytesPerRow + img.width), y * img.width);
  }
  return out;
}
