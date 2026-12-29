import type { Lane } from "./lane";
import {
  EngineError,
  type Bytes,
  type Level,
  type MarkOptions,
  type Opened,
  type Request,
  type Results,
  type Sheet,
} from "./protocol";

/** Ce que l'utilisateur regarde passe avant ce qu'il attend, puis les vignettes. */
export const Priority = { View: 0, Export: 1, Thumbnail: 2 } as const;
type Priority = (typeof Priority)[keyof typeof Priority];

interface TaskOptions {
  priority: Priority;
  signal?: AbortSignal | undefined;
}

interface Task {
  key: number | null;
  priority: Priority;
  signal: AbortSignal | undefined;
  request: Request;
  resolve: (value: never) => void;
  reject: (error: unknown) => void;
}

interface Slot {
  lane: Lane;
  busy: boolean;
  /** Documents ouverts dans ce worker, du moins au plus récemment utilisé. */
  open: number[];
}

/** Documents gardés ouverts par worker. Au-delà, le plus ancien est refermé. */
const MAX_OPEN = 5;

/**
 * Répartit le travail entre plusieurs workers.
 *
 * Une page va de préférence au worker qui a déjà ouvert son document : décoder
 * une photo coûte plus cher que la filigraner. Un worker qui plante est
 * remplacé, et seule la page fautive échoue.
 */
export class Pool {
  #slots: Slot[] = [];
  #tasks: Task[] = [];
  #sources = new Map<number, { bytes: Bytes; pages: number }>();

  constructor(
    private readonly size: number,
    private readonly createLane: () => Lane,
  ) {}

  /** Démarre un worker d'avance pour que le premier fichier s'ouvre vite. */
  warm() {
    if (this.#slots.length === 0) this.#addSlot();
  }

  async open(key: number, bytes: Bytes): Promise<Opened> {
    this.#sources.set(key, { bytes, pages: 1 });
    try {
      const opened = await this.#add(key, { type: "open", key, bytes }, { priority: Priority.View });
      const source = this.#sources.get(key);
      if (source) source.pages = opened.pages;
      return opened;
    } catch (error) {
      this.#sources.delete(key);
      throw error;
    }
  }

  close(key: number) {
    this.#sources.delete(key);
    for (const task of this.#take((t) => t.key === key)) task.reject(aborted());
    // Un worker occupé refermera le document quand il aura besoin de place.
    for (const slot of this.#slots) {
      if (!slot.busy && slot.open.includes(key)) void this.#work(slot, () => this.#closeIn(slot, key));
    }
  }

  preview(
    key: number,
    page: number,
    longSide: number,
    mark: MarkOptions | null,
    options: TaskOptions,
  ): Promise<Sheet> {
    return this.#add(key, { type: "preview", key, page, longSide, mark }, options);
  }

  stamp(key: number, page: number, mark: MarkOptions, quality: Level, options: TaskOptions) {
    return this.#add(key, { type: "stamp", key, page, mark, quality }, options);
  }

  /** Assemble des pages en un PDF, dans l'ordre du tableau. */
  bind(sheets: Sheet[], signal?: AbortSignal): Promise<Bytes> {
    return this.#add(null, { type: "bind", sheets }, { priority: Priority.Export, signal });
  }

  #add<R extends Request>(
    key: number | null,
    request: R,
    { priority, signal }: TaskOptions,
  ): Promise<Results[R["type"]]> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(aborted());
        return;
      }
      const task: Task = { key, priority, signal, request, resolve, reject };
      signal?.addEventListener(
        "abort",
        () => {
          if (this.#take((t) => t === task).length > 0) reject(aborted());
        },
        { once: true },
      );
      // Tri stable : à priorité égale, premier arrivé, premier servi.
      const after = this.#tasks.findIndex((t) => t.priority > priority);
      this.#tasks.splice(after === -1 ? this.#tasks.length : after, 0, task);
      this.#dispatch();
    });
  }

  #take(match: (task: Task) => boolean): Task[] {
    const taken = this.#tasks.filter(match);
    this.#tasks = this.#tasks.filter((task) => !taken.includes(task));
    return taken;
  }

  #addSlot(): Slot {
    const slot: Slot = { lane: this.createLane(), busy: false, open: [] };
    this.#slots.push(slot);
    return slot;
  }

  #dispatch() {
    for (const slot of [...this.#slots]) {
      if (!slot.busy) this.#next(slot);
    }
    while (this.#tasks.length > 0 && this.#slots.length < this.size) {
      if (!this.#next(this.#addSlot())) break;
    }
  }

  #next(slot: Slot): boolean {
    const task = this.#tasks.find((t) => this.#suits(slot, t));
    if (!task) return false;
    this.#take((t) => t === task);
    void this.#work(slot, () => this.#run(slot, task));
    return true;
  }

  /** Une image déjà décodée ailleurs attend son worker plutôt que d'être décodée deux fois. */
  #suits(slot: Slot, { key }: Task): boolean {
    if (key === null || slot.open.includes(key)) return true;
    if ((this.#sources.get(key)?.pages ?? 1) > 1) return true;
    return !this.#slots.some((other) => other.open.includes(key));
  }

  async #work(slot: Slot, job: () => Promise<void>) {
    slot.busy = true;
    await job();
    slot.busy = false;
    if (slot.lane.dead) this.#slots = this.#slots.filter((other) => other !== slot);
    this.#dispatch();
  }

  async #run(slot: Slot, task: Task) {
    try {
      if (task.key !== null && task.request.type !== "open") await this.#ensureOpen(slot, task.key);
      if (task.request.type === "open") await this.#makeRoom(slot, task.request.key);
      const value = await slot.lane.send(task.request);
      if (task.signal?.aborted) task.reject(aborted());
      else task.resolve(value as never);
    } catch (error) {
      if (task.request.type === "open") forget(slot, task.request.key);
      task.reject(error);
    }
  }

  async #ensureOpen(slot: Slot, key: number) {
    if (slot.open.includes(key)) {
      forget(slot, key);
      slot.open.push(key);
      return;
    }
    const source = this.#sources.get(key);
    if (!source) throw aborted();
    await this.#makeRoom(slot, key);
    try {
      await slot.lane.send({ type: "open", key, bytes: source.bytes });
    } catch (error) {
      forget(slot, key);
      throw error;
    }
  }

  /** Note le document comme ouvert tout de suite, pour qu'aucun autre worker ne l'ouvre aussi. */
  async #makeRoom(slot: Slot, key: number) {
    slot.open.push(key);
    for (const old of [...slot.open]) {
      const unused = !this.#sources.has(old);
      if (old !== key && (unused || slot.open.length > MAX_OPEN)) await this.#closeIn(slot, old);
    }
  }

  async #closeIn(slot: Slot, key: number) {
    forget(slot, key);
    await slot.lane.send({ type: "close", key }).catch(() => undefined);
  }
}

function forget(slot: Slot, key: number) {
  slot.open = slot.open.filter((other) => other !== key);
}

function aborted(): EngineError {
  return new EngineError("aborted");
}

export function isAborted(error: unknown): boolean {
  return error instanceof EngineError && error.code === "aborted";
}

/** Laisse un cœur à l'interface, et reste sobre sur les petits appareils. */
export function poolSize(cores: number, memoryGb: number | undefined): number {
  const limit = memoryGb !== undefined && memoryGb < 4 ? 2 : 4;
  return Math.min(limit, Math.max(1, cores - 1));
}
