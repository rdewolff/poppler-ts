import { PopplerError } from "../errors.js";
import { inflateZlib } from "./flate.js";
import { isArray, isName, isStream, type PdfDict, type PdfObject, type PdfStream } from "./primitives.js";

export function decodeStream(stream: PdfStream, resolve: (obj: PdfObject) => PdfObject): Uint8Array {
  const dict = stream.dict;
  const filterObj = dict.get("Filter");
  if (!filterObj) return stream.data;

  const filters: string[] = [];
  if (isName(filterObj)) {
    filters.push(filterObj.value);
  } else if (isArray(filterObj)) {
    for (const f of filterObj) {
      if (!isName(f)) throw new PopplerError("invalid_pdf", "Invalid Filter array");
      filters.push(f.value);
    }
  } else {
    throw new PopplerError("invalid_pdf", "Invalid Filter");
  }

  let data = stream.data;
  for (const f of filters) {
    if (f === "FlateDecode" || f === "Fl") {
      data = inflateZlib(data);
      continue;
    }
    throw new PopplerError("unsupported_feature", `Unsupported stream filter: ${f}`);
  }
  return data;
}

export function expectStream(obj: PdfObject): PdfStream {
  if (!isStream(obj)) throw new PopplerError("invalid_pdf", "Expected stream");
  return obj;
}

export function expectDict(obj: PdfObject): PdfDict {
  if (!(obj instanceof Map)) throw new PopplerError("invalid_pdf", "Expected dictionary");
  return obj;
}

