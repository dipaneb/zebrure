import type { MarkOptions, Request, Response } from "./protocol";
import workerUrl from "./worker?worker&url";

/** Au-delà, on considère que le fichier bloque le moteur. */
const TIMEOUT_MS = 60_000;

export class EngineError extends Error {
  constructor(
    readonly code: string,
    readonly detail = "",
  ) {
    super(code);
  }
}

/**
 * Pilote le worker. Les demandes passent une par une ; si le moteur plante ou
 * se bloque, il est remplacé et les documents sont rouverts au besoin.
 */
export class Engine {
  #worker: Worker | null = null;
  #open = new Set<number>();
  #sources = new Map<number, Uint8Array<ArrayBuffer>>();
  #queue: Promise<unknown> = Promise.resolve();

  /** Ouvre un document et renvoie son nombre de pages. */
  open(key: number, bytes: Uint8Array<ArrayBuffer>): Promise<number> {
    return this.#enqueue(async () => {
      this.#sources.set(key, bytes);
      try {
        return await this.#load(key);
      } catch (error) {
        this.#sources.delete(key);
        throw error;
      }
    });
  }

  close(key: number): Promise<void> {
    return this.#enqueue(async () => {
      this.#sources.delete(key);
      if (this.#open.delete(key)) await this.#send({ type: "close", key });
    });
  }

  preview(key: number, page: number, longSide: number, mark: MarkOptions | null) {
    return this.#enqueue(async () => {
      await this.#load(key);
      return (await this.#send({ type: "preview", key, page, longSide, mark })) as Uint8Array<ArrayBuffer>;
    });
  }

  /** Réunit toutes les pages des documents donnés en un seul PDF. */
  export(
    documents: { key: number; pages: number }[],
    mark: MarkOptions,
    onPage: () => void,
  ): Promise<Uint8Array<ArrayBuffer>> {
    return this.#enqueue(async () => {
      await this.#send({ type: "export-start" });
      for (const { key, pages } of documents) {
        await this.#load(key);
        for (let page = 0; page < pages; page++) {
          await this.#send({ type: "export-page", key, page, mark });
          onPage();
        }
      }
      return (await this.#send({ type: "export-finish" })) as Uint8Array<ArrayBuffer>;
    });
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(task);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  async #load(key: number): Promise<number> {
    if (this.#open.has(key)) return 0;
    const bytes = this.#sources.get(key);
    if (!bytes) throw new EngineError("not-open");
    const pages = (await this.#send({ type: "open", key, bytes })) as number;
    this.#open.add(key);
    return pages;
  }

  #send(request: Request) {
    const worker = (this.#worker ??= startWorker());
    return new Promise<Extract<Response, { ok: true }>["value"]>((resolve, reject) => {
      const fail = (code: string) => {
        this.#discard();
        reject(new EngineError(code));
      };
      const timer = setTimeout(() => {
        worker.onmessage = worker.onerror = null;
        fail("timeout");
      }, TIMEOUT_MS);
      worker.onmessage = ({ data }: MessageEvent<Response>) => {
        clearTimeout(timer);
        if (data.ok) resolve(data.value);
        else if (data.fatal) fail(data.code);
        else reject(new EngineError(data.code, data.detail));
      };
      worker.onerror = () => {
        clearTimeout(timer);
        fail("engine-unavailable");
      };
      worker.postMessage(request);
    });
  }

  #discard() {
    this.#worker?.terminate();
    this.#worker = null;
    this.#open.clear();
  }
}

/**
 * Un worker chargé depuis une URL suit les en-têtes HTTP de cette URL, pas la
 * politique de sécurité de la page. Chargé depuis un blob, il en hérite : le
 * code qui voit les documents ne peut donc joindre aucun autre site.
 */
function startWorker(): Worker {
  const target = new URL(workerUrl, location.href).href;
  const blob = new Blob([`import ${JSON.stringify(target)};`], { type: "text/javascript" });
  const url = URL.createObjectURL(blob);
  return new Worker(url, { type: "module" });
}
