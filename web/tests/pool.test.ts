import { describe, expect, test } from "vitest";
import { isAborted, Pool, poolSize, Priority } from "../src/pool";
import type { MarkOptions } from "../src/protocol";
import { bytesOf, FakeLanes } from "./fake-lane";

const mark: MarkOptions = { text: "Dossier", strength: 1, size: 1, seed: 1n };
const text = ({ jpeg }: { jpeg: Uint8Array }) => new TextDecoder().decode(jpeg);
const later = { priority: Priority.Export };

test("un document s'ouvre une fois et sert plusieurs fois", async () => {
  const fake = new FakeLanes();
  const pool = new Pool(4, fake.create);
  await pool.open(1, bytesOf("a"));
  const sheets = await Promise.all([1, 2, 3].map(() => pool.stamp(1, 0, mark, 1, later)));
  expect(sheets.map(text)).toEqual(["a:1", "a:1", "a:1"]);
  expect(fake.count("open")).toBe(1);
});

test("les pages d'un long PDF se répartissent entre les workers", async () => {
  const fake = new FakeLanes({ pages: () => 8, delay: () => 5 });
  const pool = new Pool(4, fake.create);
  await pool.open(1, bytesOf("a"));
  const sheets = await Promise.all([...Array(8).keys()].map((page) => pool.stamp(1, page, mark, 1, later)));
  expect(sheets.map(text)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `a:${n}`));
  expect(new Set(fake.log.map(({ lane }) => lane)).size).toBe(4);
});

test("ce que l'on regarde passe avant l'export et les vignettes", async () => {
  const fake = new FakeLanes({ delay: () => 2 });
  const pool = new Pool(1, fake.create);
  await pool.open(1, bytesOf("a"));
  const done: string[] = [];
  const note = (name: string) => () => done.push(name);
  await Promise.all([
    pool.stamp(1, 0, mark, 1, later).then(note("en cours")),
    pool.preview(1, 0, 200, mark, { priority: Priority.Thumbnail }).then(note("vignette")),
    pool.stamp(1, 0, mark, 1, later).then(note("export")),
    pool.preview(1, 0, 200, mark, { priority: Priority.View }).then(note("aperçu")),
  ]);
  expect(done).toEqual(["en cours", "aperçu", "export", "vignette"]);
});

test("beaucoup de documents : tous rendus, peu gardés ouverts", async () => {
  const fake = new FakeLanes();
  const pool = new Pool(2, fake.create);
  const keys = [...Array(30).keys()];
  await Promise.all(keys.map((key) => pool.open(key, bytesOf(`d${key}`))));
  const sheets = await Promise.all(keys.map((key) => pool.stamp(key, 0, mark, 1, later)));
  expect(sheets.map(text)).toEqual(keys.map((key) => `d${key}:1`));
  expect(fake.maxOpen).toBeLessThanOrEqual(6);
});

describe("pannes", () => {
  test("un plantage ne touche que la page fautive", async () => {
    let crashes = 0;
    const fake = new FakeLanes({
      crash: (r) => r.type === "stamp" && r.key === 2 && ++crashes === 1,
    });
    const pool = new Pool(1, fake.create);
    for (const [key, name] of [[1, "a"], [2, "b"], [3, "c"]] as const) await pool.open(key, bytesOf(name));
    const results = await Promise.allSettled([1, 2, 3].map((key) => pool.stamp(key, 0, mark, 1, later)));
    expect(results.map(({ status }) => status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
    expect(fake.lanes).toHaveLength(2);
    // Le document reste utilisable une fois le worker remplacé.
    expect(text(await pool.stamp(2, 0, mark, 1, later))).toBe("b:1");
  });

  test("un plantage à l'ouverture libère la place", async () => {
    const fake = new FakeLanes({ crash: (r) => r.type === "open" && r.key === 1 });
    const pool = new Pool(1, fake.create);
    await expect(pool.open(1, bytesOf("piège"))).rejects.toMatchObject({ code: "crashed" });
    await expect(pool.open(2, bytesOf("b"))).resolves.toMatchObject({ pages: 1 });
  });

  test("un refus garde le worker", async () => {
    const fake = new FakeLanes({ refuse: (r) => (r.type === "open" && r.key === 1 ? "corrupted" : null) });
    const pool = new Pool(1, fake.create);
    await expect(pool.open(1, bytesOf("x"))).rejects.toMatchObject({ code: "corrupted" });
    await pool.open(2, bytesOf("b"));
    expect(fake.lanes).toHaveLength(1);
  });
});

describe("annulation", () => {
  test("les demandes en attente n'atteignent jamais le moteur", async () => {
    const fake = new FakeLanes({ delay: () => 2 });
    const pool = new Pool(1, fake.create);
    await pool.open(1, bytesOf("a"));
    const { signal, abort } = withAbort();
    const results = Promise.allSettled(
      [1, 2, 3, 4].map(() => pool.stamp(1, 0, mark, 1, { ...later, signal })),
    );
    abort();
    for (const result of await results) {
      expect(result.status === "rejected" && isAborted(result.reason)).toBe(true);
    }
    expect(fake.count("stamp")).toBe(1);
  });

  test("retirer un document annule son travail et le referme", async () => {
    const fake = new FakeLanes({ delay: () => 2 });
    const pool = new Pool(1, fake.create);
    await pool.open(1, bytesOf("a"));
    await pool.open(2, bytesOf("b"));
    const other = pool.stamp(2, 0, mark, 1, later);
    const removed = pool.stamp(1, 0, mark, 1, later);
    pool.close(1);
    await expect(removed).rejects.toSatisfy(isAborted);
    await other;
    await pool.open(3, bytesOf("c"));
    expect(fake.log.some(({ request }) => request.type === "close" && request.key === 1)).toBe(true);
  });
});

test.each([
  [1, undefined, 1],
  [2, undefined, 1],
  [4, 8, 3],
  [16, 8, 4],
  [8, 2, 2],
])("%i cœurs et %s Go : %i workers", (cores, memory, expected) => {
  expect(poolSize(cores, memory)).toBe(expected);
});

function withAbort() {
  const controller = new AbortController();
  return { signal: controller.signal, abort: () => controller.abort() };
}
