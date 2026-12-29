import { button, byId, create } from "./dom";
import { archive, exportAll, type Format, type Output, type Produced } from "./exporter";
import { convertWithBrowser, formatSize, readFile } from "./files";
import { WorkerLane } from "./lane";
import { describeTraces, explain, isTextError } from "./messages";
import { applyPattern, DEFAULT_PATTERN, uniqueNames } from "./names";
import { isAborted, Pool, poolSize } from "./pool";
import { EngineError, type Level, type MarkOptions, type Opened } from "./protocol";
import { fillTemplate, formatDate, leftover, TEMPLATES } from "./templates";
import { Viewer, type PageRef } from "./viewer";

interface Item {
  key: number;
  file: File;
  /** 0 tant que le document n'est pas ouvert. */
  pages: number;
  traces: string[];
  error: string | null;
  /** Nom choisi à la main, sans extension. */
  rename: string;
}

const form = byId<HTMLFormElement>("form");
const fileList = byId<HTMLOListElement>("files");
const picker = byId<HTMLInputElement>("picker");
const pickerLabel = byId("picker-label");
const clear = byId<HTMLButtonElement>("clear");
const text = byId<HTMLTextAreaElement>("text");
const textError = byId("text-error");
const counter = byId("counter");
const stripes = byId("stripes");
const mergeRow = byId("merge-row");
const merge = byId<HTMLInputElement>("merge");
const mergedName = byId<HTMLInputElement>("merged-name");
const mergedNameRow = byId("merged-name-row");
const pattern = byId<HTMLInputElement>("pattern");
const names = byId("names");
const submit = byId<HTMLButtonElement>("submit");
const cancel = byId<HTMLButtonElement>("cancel");
const progress = byId<HTMLProgressElement>("progress");
const status = byId("status");
const results = byId<HTMLOListElement>("results");
const downloadAll = byId<HTMLAnchorElement>("download-all");

const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
const pool = new Pool(poolSize(navigator.hardwareConcurrency || 2, memory), () => new WorkerLane());
// Un motif propre à chaque visite, identique dans l'aperçu et dans le résultat.
const seed = crypto.getRandomValues(new BigUint64Array(1))[0] ?? 0n;

let items: Item[] = [];
let nextKey = 1;
let resultUrls: string[] = [];
let running: AbortController | null = null;
/** Se termine quand tous les fichiers ajoutés sont ouverts ou refusés. */
let opening: Promise<unknown> = Promise.resolve();

let textErrorFromEngine = false;

function showTextError(message: string, fromEngine = false) {
  textError.textContent = message;
  textErrorFromEngine = fromEngine;
}

const usable = () => items.filter((item) => item.pages > 0);
const cleanText = () => text.value.trim().replace(/\s+/g, " ");
const choice = (name: string) => String(new FormData(form).get(name) ?? "");
const level = (name: string) => Number(choice(name)) as Level;
const isMerged = () => merge.checked && choice("format") === "pdf" && usable().length > 1;

function currentMark(): MarkOptions | null {
  const value = cleanText();
  return value ? { text: value, strength: level("strength"), size: level("size"), seed } : null;
}

const viewer = new Viewer(pool, {
  mark: currentMark,
  quality: () => level("quality"),
  isTextError,
  onTextError: (error) => {
    if (error) showTextError(explain(error), true);
    // Un aperçu réussi n'efface pas un message qui ne vient pas de lui.
    else if (textErrorFromEngine) showTextError("");
  },
  onFailure: (key, error) => {
    const item = items.find((other) => other.key === key);
    if (!item) return;
    item.pages = 0;
    item.error = explain(error);
    pool.close(key);
    documentsChanged();
  },
});

// Documents

function addFiles(files: Iterable<File>) {
  if (running) return;
  const added = [...files].map(
    (file): Item => ({ key: nextKey++, file, pages: 0, traces: [], error: null, rename: "" }),
  );
  if (added.length === 0) return;
  items.push(...added);
  documentsChanged();
  opening = Promise.all([opening, ...added.map(openItem)]);
}

async function openItem(item: Item) {
  try {
    const { pages, traces } = await openFile(item);
    if (!items.includes(item)) return;
    item.pages = pages;
    item.traces = traces;
  } catch (error) {
    if (isAborted(error)) return;
    item.error = explain(error);
  }
  documentsChanged();
}

async function openFile({ key, file }: Item): Promise<Opened> {
  const bytes = await readFile(file);
  try {
    return await pool.open(key, bytes);
  } catch (error) {
    const unknown = error instanceof EngineError && error.code === "unsupported-format";
    if (!unknown) throw error;
    return pool.open(key, await convertWithBrowser(file));
  }
}

function removeItem(item: Item) {
  const index = items.indexOf(item);
  items = items.filter((other) => other !== item);
  pool.close(item.key);
  documentsChanged();
  // Le bouton cliqué n'existe plus : le focus va au voisin, ou au sélecteur.
  const buttons = fileList.querySelectorAll<HTMLButtonElement>(".remove");
  (buttons[Math.min(index, buttons.length - 1)] ?? picker).focus();
}

function moveItem(item: Item, to: number) {
  const from = items.indexOf(item);
  if (from === -1 || to < 0 || to >= items.length || from === to) return;
  items.splice(from, 1);
  items.splice(to, 0, item);
  documentsChanged();
  status.textContent = `${item.file.name} est maintenant en position ${to + 1} sur ${items.length}.`;
}

/** Après un ajout, un retrait, un déplacement ou une ouverture. */
function documentsChanged() {
  invalidateResults();
  renderFiles();
  renderNames();
  viewer.setPages(
    usable().flatMap(({ key, file, pages }) =>
      Array.from({ length: pages }, (_, page): PageRef => ({ key, page, name: file.name, pages })),
    ),
  );
  markCurrentFile();
}

function renderFiles() {
  fileList.replaceChildren(...items.map(renderFile));
  pickerLabel.textContent = items.length ? "Ajouter des fichiers" : "Choisir des fichiers";
  clear.hidden = items.length < 2;
  mergeRow.hidden = usable().length < 2 || choice("format") !== "pdf";
}

function renderFile(item: Item, index: number): HTMLLIElement {
  const row = create("li", { class: "file" });
  row.dataset["key"] = String(item.key);

  const open = button({ class: "open" }, () => {
    viewer.showDocument(item.key);
    markCurrentFile();
  });
  open.disabled = item.pages === 0;
  const pages = item.pages ? `${item.pages} page${item.pages > 1 ? "s" : ""}` : "";
  open.append(
    create("span", { class: "name", text: item.file.name }),
    create("span", { class: "detail", text: pages }),
  );

  const actions = create("div", { class: "file-actions" });
  if (items.length > 1) {
    const move = (step: number, symbol: string, direction: string) => {
      const node = button({ class: "icon", text: symbol, label: `${direction} ${item.file.name}` }, () => {
        moveItem(item, index + step);
        const same = fileList.children[index + step]?.querySelectorAll<HTMLButtonElement>(".icon");
        const [up, down] = same ?? [];
        const [wanted, other] = step < 0 ? [up, down] : [down, up];
        (wanted?.disabled ? other : wanted)?.focus();
      });
      node.disabled = running !== null || index + step < 0 || index + step >= items.length;
      return node;
    };
    actions.append(move(-1, "↑", "Monter"), move(1, "↓", "Descendre"));
    row.draggable = running === null;
  }
  const remove = button({ class: "remove", text: "Retirer", label: `Retirer ${item.file.name}` }, () =>
    removeItem(item),
  );
  remove.disabled = running !== null;
  actions.append(remove);
  row.append(open, actions);

  if (item.error) {
    const message = create("p", { class: "error", text: item.error });
    message.setAttribute("role", "alert");
    row.append(message);
  } else if (item.pages === 0) {
    row.append(create("p", { class: "hint", text: "Ouverture…" }));
  } else if (item.traces.length > 0) {
    row.append(create("p", { class: "hint", text: describeTraces(item.traces) }));
  }
  return row;
}

function markCurrentFile() {
  for (const row of fileList.querySelectorAll<HTMLElement>(".file")) {
    const active = row.dataset["key"] === String(viewer.currentKey);
    row.querySelector(".open")?.setAttribute("aria-pressed", String(active));
  }
}

let dragged: Item | null = null;
fileList.addEventListener("dragstart", (event) => {
  const row = (event.target as Element).closest<HTMLElement>(".file");
  dragged = items.find(({ key }) => String(key) === row?.dataset["key"]) ?? null;
  event.dataTransfer?.setData("text/plain", dragged?.file.name ?? "");
  row?.classList.add("moving");
});
fileList.addEventListener("dragover", (event) => {
  if (dragged) event.preventDefault();
});
fileList.addEventListener("drop", (event) => {
  const row = (event.target as Element).closest<HTMLElement>(".file");
  if (!dragged || !row) return;
  event.preventDefault();
  moveItem(dragged, items.findIndex(({ key }) => String(key) === row.dataset["key"]));
});
fileList.addEventListener("dragend", () => {
  dragged = null;
  fileList.querySelector(".moving")?.classList.remove("moving");
});

// Texte

function setText(value: string, start = value.length, end = value.length) {
  text.value = value;
  text.focus();
  text.setSelectionRange(start, end);
  markChanged();
}

function markChanged() {
  invalidateResults();
  showTextError("");
  counter.textContent = text.value.length > 90 ? `${text.value.length} / ${text.maxLength}` : "";
  const line = `${cleanText() || "Zébrure"}   `;
  const row = line.repeat(Math.ceil(160 / line.length));
  stripes.replaceChildren(...Array.from({ length: 24 }, () => create("span", { text: row })));
  viewer.markChanged();
}

byId("templates").append(
  ...TEMPLATES.map((template) =>
    button({ class: "chip", text: template.label }, () => {
      const { text: value, start, end } = fillTemplate(template, new Date());
      setText(value, start, end);
    }),
  ),
);

byId("add-date").addEventListener("click", () => {
  const today = formatDate(new Date());
  const value = cleanText();
  if (value.includes(today)) {
    text.focus();
    return;
  }
  const dated = value ? `${value}, ${today}` : today;
  if (dated.length <= text.maxLength) setText(dated);
  else showTextError("Il n'y a plus la place pour la date : raccourcissez le texte.");
});

// Noms des fichiers

/** Noms finals, sans extension et sans doublon, dans l'ordre de la liste. */
function outputNames(): string[] {
  const documents = usable();
  if (isMerged()) return uniqueNames([mergedName.value.trim() || "documents-filigrane"]);
  const date = new Date();
  const total = documents.length;
  return uniqueNames(
    documents.map(
      ({ file, rename }, index) =>
        rename.trim() ||
        applyPattern(pattern.value.trim() || DEFAULT_PATTERN, {
          original: file.name,
          position: index + 1,
          total,
          date,
        }),
    ),
  );
}

function renderNames() {
  const merged = isMerged();
  const documents = usable();
  byId("naming").hidden = documents.length === 0;
  byId("pattern-row").hidden = merged;
  mergedNameRow.hidden = !merged;
  names.hidden = merged;
  if (merged) return;
  names.replaceChildren(
    ...documents.map((item) => {
      const input = create("input", { label: `Nom du résultat pour ${item.file.name}` });
      input.type = "text";
      input.value = item.rename;
      input.addEventListener("input", () => {
        item.rename = input.value;
        invalidateResults();
        refreshNames();
      });
      return create("li", {}, create("span", { class: "name", text: item.file.name }), input);
    }),
  );
  refreshNames();
}

/** Le nom automatique s'affiche en filigrane du champ, prêt à être remplacé. */
function refreshNames() {
  const computed = outputNames();
  names.querySelectorAll("input").forEach((input, index) => {
    input.placeholder = computed[index] ?? "";
  });
}

// Résultats

function invalidateResults() {
  running?.abort();
  resultUrls.forEach((url) => URL.revokeObjectURL(url));
  resultUrls = [];
  results.replaceChildren();
  downloadAll.hidden = true;
  status.textContent = "";
}

function link(node: HTMLAnchorElement, { name, bytes, type }: Produced) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  resultUrls.push(url);
  node.href = url;
  node.download = name;
}

function setRunning(controller: AbortController | null) {
  running = controller;
  submit.hidden = controller !== null;
  cancel.hidden = progress.hidden = controller === null;
  picker.disabled = clear.disabled = controller !== null;
  renderFiles();
  markCurrentFile();
}

let waiting = false;

/** Vérifie que tout est prêt ; sinon, dit quoi faire et y place le curseur. */
async function checkReady(): Promise<MarkOptions | null> {
  if (items.some((item) => item.pages === 0 && !item.error)) {
    status.textContent = "Ouverture des documents…";
    waiting = true;
    await opening;
    waiting = false;
    status.textContent = "";
  }
  if (usable().length === 0) {
    status.textContent = "Choisissez d'abord au moins un document.";
    picker.focus();
    return null;
  }
  const mark = currentMark();
  if (!mark) {
    showTextError("Écrivez le texte à afficher sur le document.");
    text.focus();
    return null;
  }
  const forgotten = leftover(mark.text);
  if (forgotten) {
    showTextError(`Remplacez « ${forgotten} » par le vrai nom.`);
    const start = text.value.indexOf(forgotten);
    text.focus();
    text.setSelectionRange(start, start + forgotten.length);
    return null;
  }
  return mark;
}

async function run() {
  if (running || waiting) return;
  const mark = await checkReady();
  if (!mark) return;

  invalidateResults();
  const documents = usable();
  const computed = outputNames();
  const outputs: Output[] = isMerged()
    ? [{ name: computed[0] ?? "documents", documents }]
    : documents.map((item, index) => ({ name: computed[index] ?? "document", documents: [item] }));
  const labels = isMerged() ? ["PDF réuni"] : documents.map(({ file }) => file.name);

  const controller = new AbortController();
  setRunning(controller);
  progress.max = documents.reduce((sum, { pages }) => sum + pages, 0);
  progress.value = 0;
  status.textContent = "Ajout du filigrane…";
  const format = choice("format") as Format;
  const settings = { mark, quality: level("quality"), format, signal: controller.signal };
  const outcomes = await exportAll(pool, outputs, settings, () => progress.value++);
  setRunning(null);
  if (controller.signal.aborted) {
    status.textContent = "Traitement interrompu.";
    return;
  }

  const files: Produced[] = [];
  outcomes.forEach((outcome, index) => {
    if (!outcome.ok) {
      const message = `${labels[index]} : ${explain(outcome.error)}`;
      results.append(create("li", { class: "error", text: message }));
      if (isTextError(outcome.error)) showTextError(explain(outcome.error));
      return;
    }
    for (const file of outcome.files) {
      files.push(file);
      const node = create("a", { class: "download" });
      link(node, file);
      node.append(
        create("span", { class: "name", text: file.name }),
        create("span", { class: "detail", text: formatSize(file.bytes.length) }),
      );
      results.append(create("li", {}, node));
    }
  });
  announce(files, outcomes.filter(({ ok }) => !ok).length);
}

function announce(files: Produced[], failed: number) {
  const [first] = files;
  const failures = failed ? ` ${failed} en échec.` : "";
  if (!first) {
    status.textContent = "Aucun fichier n'a pu être créé.";
  } else if (files.length === 1) {
    status.textContent = `Votre fichier est prêt.${failures}`;
    results.querySelector<HTMLAnchorElement>("a")?.click();
  } else {
    status.textContent = `Vos ${files.length} fichiers sont prêts.${failures}`;
    link(downloadAll, { name: "documents-filigrane.zip", bytes: archive(files), type: "application/zip" });
    downloadAll.hidden = false;
  }
}

// Événements

picker.addEventListener("change", () => {
  addFiles(picker.files ?? []);
  picker.value = "";
});
clear.addEventListener("click", () => {
  items.forEach(({ key }) => pool.close(key));
  items = [];
  documentsChanged();
  picker.focus();
});
text.addEventListener("input", markChanged);
text.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});
form.addEventListener("change", ({ target }) => {
  if (!(target instanceof HTMLInputElement)) return;
  if (target.name === "strength" || target.name === "size") {
    markChanged();
  } else if (target.name === "quality" || target.name === "format" || target === merge) {
    invalidateResults();
    renderFiles();
    renderNames();
    markCurrentFile();
  }
});
for (const input of [pattern, mergedName]) {
  input.addEventListener("input", () => {
    invalidateResults();
    refreshNames();
  });
}
form.addEventListener("submit", (event) => {
  event.preventDefault();
  void run();
});
cancel.addEventListener("click", () => running?.abort());

let dragDepth = 0;
const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
const setDragging = (on: boolean) => document.body.classList.toggle("dragging", on);
addEventListener("dragenter", (event) => {
  if (hasFiles(event)) setDragging(++dragDepth > 0);
});
addEventListener("dragleave", (event) => {
  if (hasFiles(event)) setDragging(--dragDepth > 0);
});
addEventListener("dragover", (event) => {
  if (hasFiles(event)) event.preventDefault();
});
addEventListener("drop", (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  setDragging(false);
  addFiles(event.dataTransfer?.files ?? []);
});
addEventListener("paste", (event) => {
  const files = event.clipboardData?.files;
  if (files?.length) {
    event.preventDefault();
    addFiles(files);
  }
});

documentsChanged();
markChanged();
pool.warm();
if (import.meta.env.PROD) void navigator.serviceWorker?.register("./sw.js").catch(() => undefined);
