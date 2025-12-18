export type PdfObject =
  | null
  | boolean
  | number
  | PdfName
  | PdfString
  | PdfHexString
  | PdfArray
  | PdfDict
  | PdfRef
  | PdfStream;

export type PdfName = { readonly type: "name"; readonly value: string };
export type PdfString = { readonly type: "string"; readonly bytes: Uint8Array };
export type PdfHexString = { readonly type: "hex"; readonly bytes: Uint8Array };
export type PdfArray = ReadonlyArray<PdfObject>;
export type PdfDict = ReadonlyMap<string, PdfObject>;
export type PdfRef = { readonly type: "ref"; readonly obj: number; readonly gen: number };
export type PdfStream = { readonly type: "stream"; readonly dict: PdfDict; readonly data: Uint8Array };

export function pdfName(value: string): PdfName {
  return { type: "name", value };
}
export function pdfString(bytes: Uint8Array): PdfString {
  return { type: "string", bytes };
}
export function pdfHexString(bytes: Uint8Array): PdfHexString {
  return { type: "hex", bytes };
}
export function pdfRef(obj: number, gen: number): PdfRef {
  return { type: "ref", obj, gen };
}
export function pdfStream(dict: PdfDict, data: Uint8Array): PdfStream {
  return { type: "stream", dict, data };
}

export function isRef(obj: PdfObject | undefined): obj is PdfRef {
  return typeof obj === "object" && obj !== null && "type" in obj && (obj as { type?: unknown }).type === "ref";
}

export function isName(obj: PdfObject | undefined): obj is PdfName {
  return typeof obj === "object" && obj !== null && "type" in obj && (obj as { type?: unknown }).type === "name";
}

export function isDict(obj: PdfObject | undefined): obj is PdfDict {
  return obj instanceof Map;
}

export function isArray(obj: PdfObject | undefined): obj is PdfArray {
  return Array.isArray(obj);
}

export function isStream(obj: PdfObject | undefined): obj is PdfStream {
  return typeof obj === "object" && obj !== null && "type" in obj && (obj as { type?: unknown }).type === "stream";
}
