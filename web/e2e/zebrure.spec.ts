import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Download, type Page } from "@playwright/test";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../crates/zebrure/tests/fixtures/${name}`, import.meta.url));

const picker = (page: Page) => page.locator("#picker");
const text = (page: Page) => page.getByLabel("Texte du filigrane");
const submit = (page: Page) => page.getByRole("button", { name: "Ajouter le filigrane" });
const preview = (page: Page) => page.locator("#preview-image");

async function content(download: Download): Promise<string> {
  return (await readFile(await download.path())).toString("latin1");
}

test("filigrane un PDF et le télécharge", async ({ page }) => {
  await page.goto("./");
  await picker(page).setInputFiles(fixture("bulletin.pdf"));
  await expect(page.getByText("2 pages")).toBeVisible();
  await expect(preview(page)).toHaveAttribute("alt", /bulletin\.pdf, page 1/);

  const plain = await preview(page).getAttribute("src");
  await text(page).fill("Dossier de location, agence Test");
  await expect(preview(page)).not.toHaveAttribute("src", plain ?? "");
  await page.getByRole("button", { name: "Page suivante" }).click();
  await expect(preview(page)).toHaveAttribute("alt", /page 2/);

  const downloading = page.waitForEvent("download");
  await submit(page).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("bulletin - filigrane.pdf");
  const pdf = await content(download);
  expect(pdf.startsWith("%PDF-")).toBe(true);
  expect(pdf.match(/\/DCTDecode/g)).toHaveLength(2);
  expect(pdf).not.toContain("SECRET");
});

test("traite plusieurs fichiers, séparés ou réunis", async ({ page }) => {
  await page.goto("./");
  await picker(page).setInputFiles([
    fixture("bulletin.pdf"),
    fixture("photo-couchee.jpg"),
    fixture("carte.webp"),
  ]);
  await text(page).fill("Dossier de location");
  const merge = page.getByLabel("Tout réunir dans un seul PDF");
  await expect(merge).toBeVisible();
  await expect(page.getByText("Ouverture…")).toHaveCount(0);

  await submit(page).click();
  await expect(page.getByRole("status")).toHaveText("Vos 3 PDF sont prêts.");
  await expect(page.locator("#results a")).toHaveCount(3);

  await merge.check();
  await expect(page.locator("#results a")).toHaveCount(0);
  const downloading = page.waitForEvent("download");
  await submit(page).click();
  const pdf = await content(await downloading);
  expect(pdf.match(/\/DCTDecode/g)).toHaveLength(4);
});

test("explique ce qui manque et ce qui échoue", async ({ page }) => {
  await page.goto("./");
  await submit(page).click();
  await expect(page.getByRole("status")).toHaveText("Choisissez d'abord au moins un document.");

  await picker(page).setInputFiles(fixture("protege.pdf"));
  await picker(page).setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("bonjour") },
    { name: "photo.heic", mimeType: "image/heic", buffer: Buffer.from("\0\0\0\x18ftypheic\0\0\0\0") },
  ]);
  await picker(page).setInputFiles(fixture("carte.webp"));
  await expect(page.getByText("protégé par un mot de passe")).toBeVisible();
  await expect(page.getByText("Format non pris en charge")).toBeVisible();
  await expect(page.getByText("ne sait pas lire les photos HEIC")).toBeVisible();
  await expect(preview(page)).toHaveAttribute("alt", /carte\.webp/);

  await submit(page).click();
  await expect(page.locator("#text-error")).toHaveText("Écrivez le texte à afficher sur le document.");
  await text(page).fill("Bail 日本");
  await expect(page.locator("#text-error")).toContainText("日本");
  await text(page).fill("Bail");
  await expect(page.locator("#text-error")).toBeEmpty();
});

test("signale un moteur qui ne démarre pas", async ({ page }) => {
  await page.context().route("**/*.wasm", (route) => route.abort());
  await page.goto("./");
  await picker(page).setInputFiles(fixture("carte.webp"));
  await expect(page.getByText("Le moteur n'a pas pu démarrer")).toBeVisible();
});

test("ne contacte aucun autre site et n'envoie rien", async ({ page, baseURL }) => {
  const requests: string[] = [];
  page.context().on("request", (r) => {
    if (!r.url().startsWith("blob:")) requests.push(`${r.method()} ${r.url()}`);
  });
  await page.goto("./");
  await picker(page).setInputFiles(fixture("bulletin.pdf"));
  await text(page).fill("Dossier de location");
  const downloading = page.waitForEvent("download");
  await submit(page).click();
  await downloading;
  expect(requests.length).toBeGreaterThan(0);
  for (const request of requests) {
    expect(request.startsWith(`GET ${baseURL}`), request).toBe(true);
  }
});

test("le navigateur bloque les envois, dans la page et dans le worker", async ({
  page,
  browserName,
}) => {
  // Sans la politique de sécurité, cette adresse répondrait.
  await page.context().route("https://example.com/**", (route) =>
    route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, body: "reçu" }),
  );
  const attempt = () =>
    fetch("https://example.com/").then(
      () => "envoyé",
      () => "bloqué",
    );

  await page.goto("about:blank");
  expect(await page.evaluate(attempt)).toBe("envoyé");

  await page.goto("./");
  expect(await page.evaluate(attempt)).toBe("bloqué");

  test.skip(browserName !== "chromium", "Playwright n'intercepte les workers que sous Chromium");
  await picker(page).setInputFiles(fixture("carte.webp"));
  await expect(preview(page)).toHaveAttribute("alt", /carte/);
  const [worker] = page.workers();
  expect(await worker?.evaluate(attempt)).toBe("bloqué");
});
