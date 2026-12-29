import type { Lane } from "../src/lane";
import { EngineError, type Bytes, type Request, type Results, type Sheet } from "../src/protocol";

export const bytesOf = (text: string) => new TextEncoder().encode(text) as Bytes;
const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

interface Behaviour {
  /** Durée simulée, pour bousculer l'ordre d'arrivée. */
  delay?: (request: Request) => number;
  pages?: (key: number) => number;
  crash?: (request: Request) => boolean;
  refuse?: (request: Request) => string | null;
}

/** Imite le moteur : une page « rendue » contient le nom de son document et son rang. */
export class FakeLanes {
  lanes: Lane[] = [];
  log: { lane: number; request: Request }[] = [];
  maxOpen = 0;

  constructor(private readonly behaviour: Behaviour = {}) {}

  create = (): Lane => {
    const id = this.lanes.length;
    const documents = new Map<number, string>();
    let busy = false;
    const { behaviour, log } = this;
    const note = () => (this.maxOpen = Math.max(this.maxOpen, documents.size));

    const lane = {
      dead: false,
      async send<R extends Request>(request: R): Promise<Results[R["type"]]> {
        if (busy) throw new Error("un worker ne traite qu'une demande à la fois");
        if (lane.dead) throw new Error("worker mort");
        busy = true;
        log.push({ lane: id, request });
        await new Promise((done) => setTimeout(done, behaviour.delay?.(request) ?? 0));
        busy = false;
        if (behaviour.crash?.(request)) {
          lane.dead = true;
          throw new EngineError("crashed");
        }
        const refusal = behaviour.refuse?.(request);
        if (refusal) throw new EngineError(refusal);
        return answer(request) as Results[R["type"]];
      },
    };

    function answer(request: Request): Results[keyof Results] {
      switch (request.type) {
        case "open":
          documents.set(request.key, textOf(request.bytes));
          note();
          return { pages: behaviour.pages?.(request.key) ?? 1, traces: [] };
        case "close":
          documents.delete(request.key);
          return null;
        case "bind":
          return bytesOf(request.sheets.map(({ jpeg }) => textOf(jpeg)).join("|"));
        default: {
          const name = documents.get(request.key);
          if (name === undefined) throw new Error(`document ${request.key} non ouvert`);
          return sheet(`${name}:${request.page + 1}`);
        }
      }
    }

    this.lanes.push(lane);
    return lane;
  };

  count(type: Request["type"]) {
    return this.log.filter(({ request }) => request.type === type).length;
  }
}

const sheet = (content: string): Sheet => ({
  jpeg: bytesOf(content),
  widthPx: 1,
  heightPx: 1,
  widthPt: 1,
  heightPt: 1,
  notices: [],
});
