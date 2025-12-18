import { PopplerError } from "../errors.js";
import type { RasterImage } from "../raster-image.js";

export function encodePpm(_image: RasterImage): Uint8Array {
  throw new PopplerError("unsupported_feature", "PPM encoding not implemented yet.");
}

