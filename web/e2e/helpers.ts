import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, type Download, type Locator, type Page } from "@playwright/test";

export const fixture = (name: string) =>
  fileURLToPath(new URL(`../../crates/zebrure/tests/fixtures/${name}`, import.meta.url));

/** L'outil vu par quelqu'un qui s'en sert. */
export class Tool {
  readonly picker: Locator;
  readonly text: Locator;
  readonly submit: Locator;
  readonly status: Locator;
  readonly preview: Locator;
  readonly rows: Locator;
  readonly results: Locator;
  readonly textError: Locator;

  constructor(readonly page: Page) {
    this.picker = page.locator("#picker");
    this.text = page.getByLabel("Texte du filigrane");
    this.submit = page.getByRole("button", { name: "Ajouter le filigrane" });
    this.status = page.locator("#status");
    this.preview = page.locator("#preview-image");
    this.rows = page.locator("#files > li");
    this.results = page.locator("#results a");
    this.textError = page.locator("#text-error");
  }

  async add(...names: string[]) {
    await this.picker.setInputFiles(names.map(fixture));
  }

  /** Ajoute des fichiers et attend qu'ils soient tous ouverts. */
  async open(...names: string[]) {
    const before = await this.rows.count();
    await this.add(...names);
    await expect(this.rows).toHaveCount(before + names.length);
    await expect(this.page.getByText("Ouverture…")).toHaveCount(0);
  }

  async download(action: Locator = this.submit): Promise<{ name: string; bytes: Buffer }> {
    const [download] = await Promise.all([this.page.waitForEvent("download"), action.click()]);
    return { name: download.suggestedFilename(), bytes: await contents(download) };
  }

  async advanced() {
    await this.page.getByText("Options avancées").click();
  }

  names() {
    return this.rows.locator(".open .name").allTextContents();
  }
}

const contents = async (download: Download) => readFile(await download.path());

/** Taille de chaque page d'un PDF produit par Zébrure, dans l'ordre. */
export function pageSizes(pdf: Buffer): string[] {
  return [...pdf.toString("latin1").matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map(
    ([, w, h]) => `${Math.round(Number(w))}x${Math.round(Number(h))}`,
  );
}

type Color = [number, number, number];

/** Couleur moyenne aux quatre coins de l'image affichée. */
export function corners(image: Locator): Promise<Color[]> {
  return image.evaluate(async (node: HTMLImageElement) => {
    await node.decode();
    const canvas = document.createElement("canvas");
    canvas.width = node.naturalWidth;
    canvas.height = node.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const size = Math.round(Math.min(canvas.width, canvas.height) / 10);
    const [right, bottom] = [canvas.width - size, canvas.height - size];
    return [[0, 0], [right, 0], [0, bottom], [right, bottom]].map(([x, y]) => {
      const { data } = context.getImageData(x!, y!, size, size);
      const sum = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c]! += data[i + c]!;
      return sum.map((v) => Math.round(v / (data.length / 4))) as [number, number, number];
    });
  });
}

/** Rouge, vert, bleu, jaune : la page est entière et dans le bon sens. */
export function expectUpright([red, green, blue, yellow]: Color[]) {
  const strongest = (color: Color) => color.indexOf(Math.max(...color));
  expect([red!, green!, blue!].map(strongest)).toEqual([0, 1, 2]);
  expect(yellow![0]).toBeGreaterThan(130);
  expect(yellow![1]).toBeGreaterThan(110);
  expect(yellow![2]).toBeLessThan(110);
}
