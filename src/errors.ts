export type PopplerErrorCode =
  | "invalid_pdf"
  | "encrypted"
  | "bad_password"
  | "unsupported_feature"
  | "io"
  | "internal";

export class PopplerError extends Error {
  readonly code: PopplerErrorCode;

  constructor(code: PopplerErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PopplerError";
    this.code = code;
  }
}

