import { EngineError, type Request, type Response, type Results } from "./protocol";
import workerUrl from "./worker?worker&url";

/** Au-delà, on considère que le fichier bloque le moteur. */
const TIMEOUT_MS = 60_000;

/** Un worker, qui traite une demande à la fois. Remplaçable par un faux dans les tests. */
export interface Lane {
  send<R extends Request>(request: R): Promise<Results[R["type"]]>;
  /** Vrai si le worker est mort : ses documents ouverts sont perdus. */
  readonly dead: boolean;
}

export class WorkerLane implements Lane {
  #worker = startWorker();
  dead = false;

  send<R extends Request>(request: R): Promise<Results[R["type"]]> {
    const worker = this.#worker;
    return new Promise((resolve, reject) => {
      const settle = () => {
        clearTimeout(timer);
        worker.onmessage = worker.onerror = null;
      };
      const die = (code: string) => {
        settle();
        this.dead = true;
        worker.terminate();
        reject(new EngineError(code));
      };
      const timer = setTimeout(() => die("timeout"), TIMEOUT_MS);
      worker.onmessage = ({ data }: MessageEvent<Response>) => {
        if (data.ok) {
          settle();
          resolve(data.value as Results[R["type"]]);
        } else if (data.fatal) {
          die(data.code);
        } else {
          settle();
          reject(new EngineError(data.code, data.detail));
        }
      };
      worker.onerror = () => die("engine-unavailable");
      worker.postMessage(request);
    });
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
  return new Worker(URL.createObjectURL(blob), { type: "module" });
}
