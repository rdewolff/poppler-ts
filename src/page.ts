import type { Document } from "./document.js";
import type { PageBox, Rect, RenderPageOptions, Rotation } from "./types.js";
import { PageRenderer } from "./page-renderer.js";

export class Page {
  readonly index: number;
  readonly #doc: Document;

  constructor(doc: Document, index: number) {
    this.#doc = doc;
    this.index = index;
  }

  label(): string | null {
    return null;
  }

  rotation(): Rotation {
    return this.#doc._getPdf().getPageRotation(this.index);
  }

  pageRect(box: PageBox = "crop"): Rect {
    return this.#doc._getPdf().getPageRect(this.index, box);
  }

  async render(options?: RenderPageOptions) {
    const renderer = new PageRenderer();
    return renderer.renderPage(this, options);
  }

  /** @internal */
  _getDocument(): Document {
    return this.#doc;
  }
}

