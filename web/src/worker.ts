import init, { Binder, Document, Mark, type Sheet as RawSheet } from "./engine/zebrure.js";
import type { Bytes, MarkOptions, Request, Response, Results, Sheet } from "./protocol";

const ready = init();
const documents = new Map<number, Document>();

function find(key: number): Document {
  const found = documents.get(key);
  if (!found) throw new Error("not-open");
  return found;
}

const createMark = ({ text, strength, size, seed }: MarkOptions) => new Mark(text, strength, size, seed);

function unpack(raw: RawSheet): Sheet {
  const { widthPx, heightPx, widthPt, heightPt, notices } = raw;
  const jpeg = raw.jpeg as Bytes;
  raw.free();
  return { jpeg, widthPx, heightPx, widthPt, heightPt, notices };
}

function handle(request: Request): Results[keyof Results] {
  switch (request.type) {
    case "open": {
      const opened = new Document(request.bytes);
      documents.set(request.key, opened);
      return { pages: opened.pageCount, traces: opened.traces };
    }
    case "close":
      documents.get(request.key)?.free();
      documents.delete(request.key);
      return null;
    case "preview": {
      const mark = request.mark ? createMark(request.mark) : undefined;
      return unpack(find(request.key).preview(request.page, request.longSide, mark));
    }
    case "stamp": {
      const mark = createMark(request.mark);
      try {
        return unpack(find(request.key).stamp(request.page, mark, request.quality));
      } finally {
        mark.free();
      }
    }
    case "bind": {
      const binder = new Binder();
      for (const s of request.sheets) binder.add(s.jpeg, s.widthPx, s.heightPx, s.widthPt, s.heightPt);
      return binder.finish() as Bytes;
    }
  }
}

function describe(error: unknown): Response {
  // Un « trap » laisse la mémoire du moteur dans un état inconnu : la page
  // doit jeter ce worker et en démarrer un autre.
  if (error instanceof WebAssembly.RuntimeError || error instanceof RangeError) {
    return { ok: false, code: "crashed", detail: "", fatal: true };
  }
  const message = error instanceof Error ? error.message : String(error);
  const [code = "unknown", ...detail] = message.split(": ");
  return { ok: false, code, detail: detail.join(": "), fatal: false };
}

self.addEventListener("message", async ({ data }: MessageEvent<Request>) => {
  let response: Response;
  try {
    await ready;
  } catch {
    response = { ok: false, code: "engine-unavailable", detail: "", fatal: true };
    self.postMessage(response);
    return;
  }
  const transfer: Transferable[] = [];
  try {
    const value = handle(data);
    if (value instanceof Uint8Array) transfer.push(value.buffer);
    else if (value && "jpeg" in value) transfer.push(value.jpeg.buffer);
    response = { ok: true, value };
  } catch (error) {
    response = describe(error);
  }
  self.postMessage(response, { transfer });
});
