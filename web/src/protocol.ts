/** Messages échangés entre la page et le worker qui fait tourner le moteur. */

export type Strength = 0 | 1 | 2;

export interface MarkOptions {
  text: string;
  strength: Strength;
  seed: bigint;
}

export type Request =
  | { type: "open"; key: number; bytes: Uint8Array<ArrayBuffer> }
  | { type: "close"; key: number }
  | { type: "preview"; key: number; page: number; longSide: number; mark: MarkOptions | null }
  | { type: "export-start" }
  | { type: "export-page"; key: number; page: number; mark: MarkOptions }
  | { type: "export-finish" };

export type Response =
  | { ok: true; value: number | Uint8Array<ArrayBuffer> | null }
  | { ok: false; code: string; detail: string; fatal: boolean };
