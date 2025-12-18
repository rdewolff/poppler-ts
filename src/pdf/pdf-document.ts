import type { PageBox, Rect, Rotation } from "../types.js";
import { PopplerError } from "../errors.js";

export class PdfDocument {
  static parse(_bytes: Uint8Array, _opts?: { signal?: AbortSignal }): PdfDocument {
    throw new PopplerError("unsupported_feature", "PDF parsing is not implemented yet.");
  }

  readonly pageCount = 0;
  readonly isEncrypted = false;

  close(): void {}

  getPageRect(_pageIndex: number, _box: PageBox): Rect {
    throw new PopplerError("unsupported_feature", "PDF parsing is not implemented yet.");
  }

  getPageRotation(_pageIndex: number): Rotation {
    return 0;
  }
}

