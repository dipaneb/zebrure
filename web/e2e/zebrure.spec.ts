import AxeBuilder from "@axe-core/playwright";
import { unzipSync } from "fflate";
import { expect, test as base, type Page } from "@playwright/test";
import { corners, expectUpright, fixture, pageSizes, Tool } from "./helpers";

const test = base.extend<{ tool: Tool }>({
  tool: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("./");
    await use(new Tool(page));
    expect(errors, "aucune erreur JavaScript").toEqual([]);
  },
});

const A4 = "595x842";

test.describe("préparer un dossier de location", () => {
  test("un PDF : exemple de texte, aperçu, téléchargement", async ({ tool, page }) => {
    await tool.open("bulletin.pdf");
    await expect(page.locator("#preview-caption")).toHaveText("bulletin.pdf, page 1 sur 2");
    const plain = await tool.preview.getAttribute("src");

    // L'exemple sélectionne la partie à remplacer : il suffit de taper.
    await page.getByRole("button", { name: "Location" }).click();
    await page.keyboard.type("agence Dupont");
    await expect(tool.text).toHaveValue(/^Dossier de location, agence Dupont, \d\d\/\d\d\/\d{4}$/);
    await expect(tool.preview).not.toHaveAttribute("src", plain ?? "");

    const { name, bytes } = await tool.download();
    expect(name).toBe("bulletin-filigrane.pdf");
    expect(pageSizes(bytes)).toEqual([A4, A4]);
    expect(bytes.toString("latin1")).not.toContain("SECRET");
    await expect(tool.status).toHaveText("Votre fichier est prêt.");
  });

  test("un lot : les fichiers sortent dans l'ordre d'entrée", async ({ tool, page }) => {
    const input = ["cas/page-geante.pdf", "bulletin.pdf", "cas/iphone.heic", "cas/capture.gif", "carte.webp"];
    await tool.open(...input);
    await tool.text.fill("Dossier de location");
    await tool.submit.click();
    await expect(tool.status).toHaveText("Vos 5 fichiers sont prêts.");
    const expected = ["page-geante", "bulletin", "iphone", "capture", "carte"].map((n) => `${n}-filigrane.pdf`);
    await expect(tool.results.locator(".name")).toHaveText(expected);

    const zip = await tool.download(page.getByRole("link", { name: "Tout télécharger" }));
    const entries = unzipSync(zip.bytes);
    expect(Object.keys(entries)).toEqual(expected);
    for (const bytes of Object.values(entries)) {
      expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe("%PDF-");
    }
  });

  test("réunir : l'ordre choisi est celui des pages", async ({ tool, page }) => {
    await tool.open("bulletin.pdf", "cas/recadre.pdf", "carte.webp");
    await page.getByRole("button", { name: "Monter carte.webp" }).click();
    await page.getByRole("button", { name: "Monter carte.webp" }).click();
    expect(await tool.names()).toEqual(["carte.webp", "bulletin.pdf", "recadre.pdf"]);
    await expect(page.getByRole("button", { name: "Descendre carte.webp" })).toBeFocused();

    await tool.text.fill("Dossier de location");
    await page.getByLabel(/Tout réunir/).check();
    const { name, bytes } = await tool.download();
    expect(name).toBe("documents-filigrane.pdf");
    expect(pageSizes(bytes)).toEqual(["842x533", A4, A4, "300x400"]);
  });

  test("déplacer un fichier à la souris", async ({ tool }) => {
    await tool.open("bulletin.pdf", "carte.webp", "cas/capture.gif");
    await tool.rows.nth(2).locator(".name").dragTo(tool.rows.nth(0).locator(".name"));
    expect(await tool.names()).toEqual(["capture.gif", "bulletin.pdf", "carte.webp"]);
  });
});

test.describe("photos et scans", () => {
  test("une photo d'iPhone est redressée et ses secrets annoncés", async ({ tool, page }) => {
    await tool.open("cas/iphone.heic");
    await expect(page.getByText(/Sera retiré : position GPS, modèle de l'appareil/)).toBeVisible();
    await expect(tool.preview).toHaveAttribute("alt", /iphone\.heic/);
    expectUpright(await corners(tool.preview));
    await tool.text.fill("Dossier");
    const { bytes } = await tool.download();
    expect(bytes.toString("latin1")).not.toMatch(/Exif|MarqueTest|AUTEUR-SECRET/);
  });

  for (const name of ["telephone.jpg", "scan-cmjn.pdf", "scan-jpeg2000.pdf", "scan.tiff", "photo.avif"]) {
    test(`${name} s'affiche entier et à l'endroit`, async ({ tool }) => {
      await tool.open(`cas/${name}`);
      await expect(tool.preview).toHaveAttribute("alt", new RegExp(name));
      expectUpright(await corners(tool.preview));
    });
  }

  test("un champ de formulaire invisible est signalé", async ({ tool, page }) => {
    await tool.open("cas/formulaire-sans-apparence.pdf");
    await expect(page.locator("#preview-notice")).toContainText("Un champ rempli n'est pas visible");
  });
});

test.describe("options avancées", () => {
  test("numérotation, nom choisi et doublons", async ({ tool, page }) => {
    await tool.open("bulletin.pdf", "carte.webp", "carte.webp");
    await tool.advanced();
    await page.getByLabel("Modèle appliqué à tous").fill("{n} {nom}");
    await page.getByLabel("Nom du résultat pour bulletin.pdf").fill("Paie: novembre");
    await tool.text.fill("Dossier");
    await tool.submit.click();
    await expect(tool.results.locator(".name")).toHaveText([
      "Paie- novembre.pdf",
      "02 carte.pdf",
      "03 carte.pdf",
    ]);
  });

  test("images JPG, une par page", async ({ tool, page }) => {
    await tool.open("bulletin.pdf");
    await tool.advanced();
    await page.getByText("Images JPG").click();
    await tool.text.fill("Dossier");
    await tool.submit.click();
    await expect(tool.results.locator(".name")).toHaveText([
      "bulletin-filigrane-page-1.jpg",
      "bulletin-filigrane-page-2.jpg",
    ]);
    const { bytes } = await tool.download(tool.results.first());
    expect(bytes.subarray(0, 3).toString("hex")).toBe("ffd8ff");
  });

  test("la qualité légère allège vraiment le fichier", async ({ tool, page }) => {
    await tool.open("cas/scan-jpeg.pdf");
    await tool.text.fill("Dossier de location");
    const standard = await tool.download();
    await tool.advanced();
    await page.getByText("Légère", { exact: true }).click();
    const light = await tool.download();
    expect(light.bytes.length * 2).toBeLessThan(standard.bytes.length);
  });
});

test.describe("aperçu", () => {
  test("toutes les pages, navigation au clavier et original", async ({ tool, page }) => {
    await tool.open("bulletin.pdf", "cas/formats-melanges.pdf");
    await tool.text.fill("Dossier");
    const strip = page.locator("#strip button");
    await expect(strip).toHaveCount(7);
    await expect(page.locator("#strip img[src]").first()).toBeVisible();

    await strip.first().focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#preview-caption")).toHaveText("formats-melanges.pdf, page 1 sur 5");
    await expect(strip.nth(2)).toBeFocused();

    await expect(tool.preview).toHaveAttribute("alt", /formats-melanges\.pdf, page 1/);
    const marked = await tool.preview.getAttribute("src");
    await page.getByRole("button", { name: "Voir l'original" }).click();
    await expect(tool.preview).not.toHaveAttribute("src", marked ?? "");
  });

  test("l'agrandissement montre le résultat final", async ({ tool, page }) => {
    await tool.open("bulletin.pdf");
    await tool.text.fill("Dossier");
    await page.getByRole("button", { name: "Agrandir" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("status")).toContainText("Résultat final, 1653 × 2338 pixels");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});

test.describe("quand quelque chose ne va pas", () => {
  test("il manque un document, puis un texte", async ({ tool }) => {
    await tool.submit.click();
    await expect(tool.status).toHaveText("Choisissez d'abord au moins un document.");
    await tool.open("carte.webp");
    await tool.submit.click();
    await expect(tool.textError).toHaveText("Écrivez le texte à afficher sur le document.");
    await expect(tool.text).toBeFocused();
  });

  test("un exemple laissé incomplet est refusé", async ({ tool, page }) => {
    await tool.open("carte.webp");
    await expect(tool.preview).toHaveAttribute("alt", /carte/);
    const before = await tool.preview.getAttribute("src");
    await page.getByRole("button", { name: "Banque" }).click();
    await tool.submit.click();
    // Le message reste une fois l'aperçu mis à jour.
    await expect(tool.preview).not.toHaveAttribute("src", before ?? "");
    await expect(tool.textError).toHaveText("Remplacez « (nom de la banque) » par le vrai nom.");
    await expect(tool.results).toHaveCount(0);
  });

  test("des caractères impossibles à dessiner", async ({ tool }) => {
    await tool.open("carte.webp");
    await tool.text.fill("Bail 日本");
    await expect(tool.textError).toContainText("日本");
    await tool.text.fill("Bail");
    await expect(tool.textError).toBeEmpty();
  });

  test("les mauvais fichiers sont expliqués sans bloquer les bons", async ({ tool }) => {
    await tool.open("protege.pdf", "cas/201-pages.pdf", "cas/scan-2-pages.tiff", "carte.webp");
    await tool.picker.setInputFiles([
      { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("bonjour") },
      { name: "vide.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(0) },
    ]);
    for (const [name, message] of [
      ["protege.pdf", "protégé par un mot de passe"],
      ["201-pages.pdf", "dépasse 200 pages"],
      ["scan-2-pages.tiff", "contient plusieurs pages"],
      ["notes.txt", "Format non pris en charge"],
      ["vide.pdf", "Ce fichier est vide"],
    ] as const) {
      await expect(tool.rows.filter({ hasText: name }).getByRole("alert")).toContainText(message);
    }
    await tool.text.fill("Dossier");
    expect((await tool.download()).name).toBe("carte-filigrane.pdf");
  });

  test("cliquer avant la fin de l'ouverture n'est pas une erreur", async ({ tool }) => {
    await tool.text.fill("Dossier");
    await tool.add("cas/iphone.heic");
    expect((await tool.download()).name).toBe("iphone-filigrane.pdf");
  });

  test("changer un réglage efface les anciens résultats", async ({ tool, page }) => {
    await tool.open("carte.webp");
    await tool.text.fill("Dossier");
    await tool.download();
    await expect(tool.results).toHaveCount(1);
    await page.getByText("Forte", { exact: true }).click();
    await expect(tool.results).toHaveCount(0);
  });

  test("retirer des fichiers", async ({ tool, page }) => {
    await tool.open("bulletin.pdf", "carte.webp");
    await page.getByRole("button", { name: "Retirer bulletin.pdf" }).click();
    await expect(page.locator("#preview-caption")).toHaveText("carte.webp");
    await page.getByRole("button", { name: "Retirer carte.webp" }).click();
    await expect(tool.preview).toBeHidden();
    await expect(page.getByText("Déposez vos documents ici")).toBeVisible();
  });

  base("le moteur ne démarre pas", async ({ page }) => {
    await page.context().route("**/*.wasm", (route) => route.abort());
    await page.goto("./");
    await new Tool(page).add("carte.webp");
    await expect(page.getByText("Le moteur n'a pas pu démarrer")).toBeVisible();
  });
});

test.describe("confidentialité", () => {
  base("aucun autre site contacté, aucun envoi", async ({ page, baseURL }) => {
    const requests: string[] = [];
    page.context().on("request", (r) => {
      if (!r.url().startsWith("blob:")) requests.push(`${r.method()} ${r.url()}`);
    });
    await page.goto("./");
    const tool = new Tool(page);
    await tool.open("bulletin.pdf");
    await tool.text.fill("Dossier de location");
    await tool.download();
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) expect(request.startsWith(`GET ${baseURL}`), request).toBe(true);
  });

  base("le navigateur bloque tout envoi, page et workers", async ({ page, browserName }) => {
    // Sans la politique de sécurité, cette adresse répondrait.
    await page.context().route("https://example.com/**", (route) =>
      route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, body: "reçu" }),
    );
    const attempt = () => fetch("https://example.com/").then(() => "envoyé", () => "bloqué");
    await page.goto("about:blank");
    expect(await page.evaluate(attempt)).toBe("envoyé");
    await page.goto("./");
    expect(await page.evaluate(attempt)).toBe("bloqué");

    base.skip(browserName !== "chromium", "Playwright n'intercepte les workers que sous Chromium");
    await new Tool(page).open("carte.webp");
    expect(page.workers().length).toBeGreaterThan(0);
    for (const worker of page.workers()) expect(await worker.evaluate(attempt)).toBe("bloqué");
  });

  base("tout fonctionne sans connexion après une première visite", async ({ browser, browserName, baseURL }) => {
    base.skip(browserName !== "chromium", "Playwright ne simule la coupure des service workers que sous Chromium");
    const context = await browser.newContext({ serviceWorkers: "allow", baseURL: baseURL! });
    const page = await context.newPage();
    await page.goto("./");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await context.setOffline(true);
    await page.reload();
    const tool = new Tool(page);
    await tool.open("bulletin.pdf");
    await tool.text.fill("Dossier de location");
    expect((await tool.download()).name).toBe("bulletin-filigrane.pdf");
    await context.close();
  });
});

test.describe("accessibilité", () => {
  // Les rayures de la feuille vide sont un décor, caché aux lecteurs d'écran.
  const audit = async (page: Page) =>
    (await new AxeBuilder({ page }).exclude("#stripes").analyze()).violations.map(({ id, nodes }) => `${id} : ${nodes[0]?.html}`);

  test("aucun défaut détecté, vide puis rempli", async ({ tool, page }) => {
    expect(await audit(page)).toEqual([]);
    await tool.open("bulletin.pdf", "protege.pdf", "cas/iphone.heic");
    await tool.advanced();
    await tool.text.fill("Dossier de location");
    await tool.submit.click();
    await expect(tool.results).toHaveCount(2);
    expect(await audit(page)).toEqual([]);
  });

  test("tient sur un petit téléphone", async ({ tool, page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await tool.open("bulletin.pdf", "cas/formats-melanges.pdf");
    await tool.advanced();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test("vingt photos de téléphone sont prêtes rapidement", async ({ tool }) => {
  await tool.picker.setInputFiles(Array.from({ length: 20 }, () => fixture("cas/telephone.jpg")));
  await tool.text.fill("Dossier de location");
  await expect(tool.rows.locator(".detail", { hasText: "1 page" })).toHaveCount(20);
  const start = Date.now();
  await tool.submit.click();
  await expect(tool.status).toHaveText("Vos 20 fichiers sont prêts.", { timeout: 20_000 });
  // Seuil large pour les machines partagées ; environ 1 à 2 s sur un ordinateur récent.
  expect(Date.now() - start).toBeLessThan(15_000);
});
