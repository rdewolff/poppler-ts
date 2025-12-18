import { PopplerError } from "./errors.js";
import type { LoadOptions } from "./types.js";
import { PdfDocument } from "./pdf/pdf-document.js";
import { Page } from "./page.js";

export class Document {
  static async load(data: ArrayBuffer | Uint8Array, options?: LoadOptions): Promise<Document> {
    options?.signal?.throwIfAborted();
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const pdf = PdfDocument.parse(bytes, options?.signal ? { signal: options.signal } : undefined);
    return new Document(pdf);
  }

  readonly #pdf: PdfDocument;
  #closed = false;

  private constructor(pdf: PdfDocument) {
    this.#pdf = pdf;
  }

  get pageCount(): number {
    this.#ensureOpen();
    return this.#pdf.pageCount;
  }

  isEncrypted(): boolean {
    this.#ensureOpen();
    return this.#pdf.isEncrypted;
  }

  isLocked(): boolean {
    this.#ensureOpen();
    return this.#pdf.isEncrypted;
  }

  unlock(_ownerPassword: string, _userPassword: string): boolean {
    this.#ensureOpen();
    if (!this.#pdf.isEncrypted) return true;
    throw new PopplerError("unsupported_feature", "Encrypted PDFs are not supported yet.");
  }

  getPage(index: number): Page {
    this.#ensureOpen();
    if (!Number.isInteger(index) || index < 0 || index >= this.#pdf.pageCount) {
      throw new RangeError(`Page index out of range: ${index}`);
    }
    return new Page(this, index);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#pdf.close();
  }

  /** @internal */
  _getPdf(): PdfDocument {
    this.#ensureOpen();
    return this.#pdf;
  }

  #ensureOpen(): void {
    if (this.#closed) throw new PopplerError("internal", "Document is closed");
  }
}
