import { unzipSync } from "fflate";
import { expect, test } from "vitest";
import { archive, exportAll, type Format, type Outcome } from "../src/exporter";
import { Pool } from "../src/pool";
import { bytesOf, FakeLanes } from "./fake-lane";

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const settings = (format: Format = "pdf", signal = new AbortController().signal) => ({
  mark: { text: "Dossier", strength: 1, size: 1, seed: 1n } as const,
  quality: 1 as const,
  format,
  signal,
});
const summary = (outcomes: Outcome[]) =>
  outcomes.map((o) => (o.ok ? o.files.map((f) => `${f.name}=${decode(f.bytes)}`) : "échec"));

async function setup(names: string[], fake: FakeLanes, pages = 1) {
  const pool = new Pool(4, fake.create);
  const documents = names.map((_, key) => ({ key, pages }));
  await Promise.all(names.map((name, key) => pool.open(key, bytesOf(name))));
  return { pool, documents };
}

test("l'ordre de sortie est celui de l'entrée, même si les premiers finissent en dernier", async () => {
  const names = [...Array(20).keys()].map((n) => `doc${n}`);
  const fake = new FakeLanes({ delay: (r) => (r.type === "stamp" ? 40 - r.key * 2 : 0) });
  const { pool, documents } = await setup(names, fake);
  const outputs = documents.map((document, i) => ({ name: `sortie${i}`, documents: [document] }));
  let done = 0;
  const outcomes = await exportAll(pool, outputs, settings(), () => done++);
  expect(summary(outcomes)).toEqual(names.map((name, i) => [`sortie${i}.pdf=${name}:1`]));
  expect(done).toBe(20);
});

test("un PDF réuni garde l'ordre des documents et de leurs pages", async () => {
  let turn = 0;
  const fake = new FakeLanes({ pages: () => 3, delay: () => [9, 1, 5][turn++ % 3] ?? 0 });
  const { pool, documents } = await setup(["a", "b", "c"], fake, 3);
  const outcomes = await exportAll(pool, [{ name: "tout", documents }], settings(), () => undefined);
  expect(summary(outcomes)).toEqual([["tout.pdf=a:1|a:2|a:3|b:1|b:2|b:3|c:1|c:2|c:3"]]);
});

test("un fichier en échec n'empêche pas les autres et garde sa place", async () => {
  const fake = new FakeLanes({ refuse: (r) => (r.type === "stamp" && r.key === 1 ? "page-size" : null) });
  const { pool, documents } = await setup(["a", "b", "c"], fake);
  const outputs = documents.map((document) => ({ name: `s${document.key}`, documents: [document] }));
  const outcomes = await exportAll(pool, outputs, settings(), () => undefined);
  expect(summary(outcomes)).toEqual([["s0.pdf=a:1"], "échec", ["s2.pdf=c:1"]]);
});

test("en JPG, chaque page a son fichier, numéroté pour rester trié", async () => {
  const { pool, documents } = await setup(["a"], new FakeLanes({ pages: () => 11 }), 11);
  const [outcome] = await exportAll(pool, [{ name: "bail", documents }], settings("jpg"), () => undefined);
  const names = outcome?.ok ? outcome.files.map(({ name }) => name) : [];
  expect(names[0]).toBe("bail-page-01.jpg");
  expect(names.at(-1)).toBe("bail-page-11.jpg");
  expect(names.toSorted()).toEqual(names);
});

test("interrompre arrête tout", async () => {
  const fake = new FakeLanes({ pages: () => 50, delay: () => 2 });
  const { pool, documents } = await setup(["a"], fake, 50);
  const controller = new AbortController();
  const outcomes = exportAll(pool, [{ name: "a", documents }], settings("pdf", controller.signal), () =>
    controller.abort(),
  );
  expect(summary(await outcomes)).toEqual(["échec"]);
  expect(fake.count("stamp")).toBeLessThan(10);
});

test("l'archive conserve l'ordre, les accents et le contenu", () => {
  const files = ["10 pièce.pdf", "2.pdf", "été.pdf"].map((name) => ({
    name,
    bytes: bytesOf(`contenu de ${name}`),
    type: "application/pdf",
  }));
  const entries = Object.entries(unzipSync(archive(files)));
  expect(entries.map(([name, bytes]) => [name, decode(bytes)])).toEqual(
    files.map(({ name, bytes }) => [name, decode(bytes)]),
  );
});
