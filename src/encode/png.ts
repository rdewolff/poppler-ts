import { PopplerError } from "../errors.js";
import type { RasterImage } from "../raster-image.js";

export function encodePng(_image: RasterImage, _opts?: { dpi?: number }): Uint8Array {
  throw new PopplerError("unsupported_feature", "PNG encoding not implemented yet.");
}

