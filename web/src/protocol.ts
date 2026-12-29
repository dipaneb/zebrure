/** Messages échangés entre la page et les workers qui font tourner le moteur. */

export type Bytes = Uint8Array<ArrayBuffer>;
export type Level = 0 | 1 | 2;

export interface MarkOptions {
  text: string;
  strength: Level;
  size: Level;
  seed: bigint;
}

export interface Opened {
  pages: number;
  /** Métadonnées présentes dans l'original, voir `Trace` côté Rust. */
  traces: string[];
}

export interface Sheet {
  jpeg: Bytes;
  widthPx: number;
  heightPx: number;
  widthPt: number;
  heightPt: number;
  /** Éléments que le moteur n'a pas su reproduire, voir `Notice` côté Rust. */
  notices: string[];
}

export type Request =
  | { type: "open"; key: number; bytes: Bytes }
  | { type: "close"; key: number }
  | { type: "preview"; key: number; page: number; longSide: number; mark: MarkOptions | null }
  | { type: "stamp"; key: number; page: number; mark: MarkOptions; quality: Level }
  | { type: "bind"; sheets: Sheet[] };

export interface Results {
  open: Opened;
  close: null;
  preview: Sheet;
  stamp: Sheet;
  bind: Bytes;
}

export type Response =
  | { ok: true; value: Results[keyof Results] }
  | { ok: false; code: string; detail: string; fatal: boolean };

export class EngineError extends Error {
  constructor(
    readonly code: string,
    readonly detail = "",
  ) {
    super(code);
    this.name = "EngineError";
  }
}
