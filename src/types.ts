export type Rotation = 0 | 90 | 180 | 270;
export type PageBox = "media" | "crop" | "bleed" | "trim" | "art";

// 0xAARRGGBB
export type Argb32 = number;

export type ImageFormat = "mono1" | "gray8" | "rgb24" | "rgba32";

export type RenderHints = number;
export const RenderHint: Readonly<{
  antialiasing: 1;
  textAntialiasing: 2;
  textHinting: 4;
}> = Object.freeze({
  antialiasing: 1,
  textAntialiasing: 2,
  textHinting: 4,
});

export type LineMode = "default" | "solid" | "shape";

export type Rect = { x: number; y: number; width: number; height: number };

export type LoadOptions = {
  ownerPassword?: string;
  userPassword?: string;
  signal?: AbortSignal;
};

export type RenderPageOptions = {
  dpi?: number;
  dpiX?: number;
  dpiY?: number;
  rotate?: Rotation;
  crop?: Rect;
  box?: PageBox;
  background?: Argb32;
  format?: ImageFormat;
  hints?: RenderHints;
  lineMode?: LineMode;
  signal?: AbortSignal;
};

