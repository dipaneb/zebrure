import init, { Document, Export, Mark } from "./engine/zebrure.js";
import type { MarkOptions, Request, Response } from "./protocol";

const ready = init();
const documents = new Map<number, Document>();
let output: Export | null = null;

function find(key: number): Document {
  const found = documents.get(key);
  if (!found) throw new Error("not-open");
  return found;
}

function mark({ text, strength, seed }: MarkOptions): Mark {
  return new Mark(text, strength, seed);
}

function handle(request: Request): number | Uint8Array<ArrayBuffer> | null {
  switch (request.type) {
    case "open": {
      const opened = new Document(request.bytes);
      documents.set(request.key, opened);
      return opened.pageCount;
    }
    case "close":
      documents.get(request.key)?.free();
      documents.delete(request.key);
      return null;
    case "preview":
      return find(request.key).preview(
        request.page,
        request.longSide,
        request.mark ? mark(request.mark) : undefined,
      ) as Uint8Array<ArrayBuffer>;
    case "export-start":
      output?.free();
      output = new Export();
      return null;
    case "export-page": {
      if (!output) throw new Error("no-export");
      const ink = mark(request.mark);
      try {
        output.add(find(request.key), request.page, ink);
      } finally {
        ink.free();
      }
      return null;
    }
    case "export-finish": {
      if (!output) throw new Error("no-export");
      const finished = output;
      output = null;
      return finished.finish() as Uint8Array<ArrayBuffer>;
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
  try {
    response = { ok: true, value: handle(data) };
  } catch (error) {
    response = describe(error);
  }
  const transfer = response.ok && response.value instanceof Uint8Array ? [response.value.buffer] : [];
  self.postMessage(response, { transfer });
});
