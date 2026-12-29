import { Engine } from "./engine";
import { formatSize, outputName, readFile } from "./files";
import { explain, isTextError } from "./messages";
import type { MarkOptions, Strength } from "./protocol";

interface Item {
  key: number;
  file: File;
  pages: number;
  error: string | null;
}

const PREVIEW_LONG_SIDE = 1400;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>("form");
const fileList = $<HTMLUListElement>("files");
const picker = $<HTMLInputElement>("picker");
const pickerLabel = $("picker-label");
const text = $<HTMLTextAreaElement>("text");
const textError = $("text-error");
const mergeRow = $("merge-row");
const merge = $<HTMLInputElement>("merge");
const submit = $<HTMLButtonElement>("submit");
const progress = $<HTMLProgressElement>("progress");
const status = $("status");
const results = $<HTMLUListElement>("results");
const blank = $("blank");
const stripes = $("stripes");
const preview = $("preview");
const previewImage = $<HTMLImageElement>("preview-image");
const previewCaption = $("preview-caption");
const previous = $<HTMLButtonElement>("previous");
const next = $<HTMLButtonElement>("next");

const engine = new Engine();
// Un motif propre à chaque visite, identique dans l'aperçu et dans le PDF.
const seed = crypto.getRandomValues(new BigUint64Array(1))[0] ?? 0n;

let items: Item[] = [];
let nextKey = 1;
let selected: number | null = null;
let page = 0;
let busy = false;
let waiting = false;
let resultUrls: string[] = [];
/** Se termine quand tous les fichiers ajoutés sont ouverts ou refusés. */
let opening: Promise<unknown> = Promise.resolve();
/** Change dès qu'un réglage change : un export commencé avant est périmé. */
let revision = 0;

const usable = () => items.filter((item) => item.pages > 0);
const cleanText = () => text.value.trim().replace(/\s+/g, " ");

function currentMark(): MarkOptions | null {
  const value = cleanText();
  if (!value) return null;
  const strength = Number(new FormData(form).get("strength")) as Strength;
  return { text: value, strength, seed };
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  content = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = content;
  return node;
}

// Documents

function addFiles(files: Iterable<File>) {
  if (busy) return;
  const added = [...files].map((file): Item => ({ key: nextKey++, file, pages: 0, error: null }));
  if (added.length === 0) return;
  items.push(...added);
  invalidateResults();
  renderFiles();
  const opened = Promise.all(
    added.map(async (item) => {
      try {
        const pages = await engine.open(item.key, await readFile(item.file));
        if (!items.includes(item)) {
          void engine.close(item.key);
          return;
        }
        item.pages = pages;
        if (selected === null) select(item.key);
      } catch (error) {
        item.error = explain(error);
      }
      renderFiles();
    }),
  );
  opening = Promise.all([opening, opened]);
}

function removeFile(item: Item) {
  const index = items.indexOf(item);
  items = items.filter((other) => other !== item);
  if (item.pages > 0) void engine.close(item.key);
  invalidateResults();
  if (selected === item.key) select(usable()[0]?.key ?? null);
  renderFiles();
  // Le bouton cliqué n'existe plus : le focus va au voisin, ou au sélecteur.
  const buttons = fileList.querySelectorAll<HTMLButtonElement>(".remove");
  (buttons[Math.min(index, buttons.length - 1)] ?? picker).focus();
}

function renderFiles() {
  fileList.replaceChildren(
    ...items.map((item) => {
      const row = element("li", "file");
      const open = element("button", "open");
      open.type = "button";
      open.disabled = item.pages === 0;
      open.setAttribute("aria-pressed", String(item.key === selected));
      open.append(
        element("span", "name", item.file.name),
        element("span", "detail", item.pages ? `${item.pages} page${item.pages > 1 ? "s" : ""}` : ""),
      );
      open.addEventListener("click", () => {
        select(item.key);
        renderFiles();
      });
      const remove = element("button", "remove", "Retirer");
      remove.type = "button";
      remove.disabled = busy;
      remove.setAttribute("aria-label", `Retirer ${item.file.name}`);
      remove.addEventListener("click", () => removeFile(item));
      row.append(open, remove);
      if (item.error) {
        const message = element("p", "error", item.error);
        message.setAttribute("role", "alert");
        row.append(message);
      } else if (item.pages === 0) {
        row.append(element("p", "hint", "Ouverture…"));
      }
      return row;
    }),
  );
  pickerLabel.textContent = items.length ? "Ajouter d'autres fichiers" : "Choisir des fichiers";
  mergeRow.hidden = usable().length < 2;
}

// Aperçu

function select(key: number | null) {
  selected = key;
  page = 0;
  blank.hidden = key !== null;
  preview.hidden = key === null;
  schedulePreview();
}

let previewWanted = false;
let previewRunning = false;

/** Un seul rendu à la fois ; pendant la frappe, seul le dernier état compte. */
async function schedulePreview() {
  previewWanted = true;
  if (previewRunning || busy) return;
  previewRunning = true;
  while (previewWanted) {
    previewWanted = false;
    await renderPreview();
  }
  previewRunning = false;
}

async function renderPreview() {
  const item = items.find(({ key }) => key === selected);
  if (!item) return;
  const shown = page;
  const total = item.pages;
  previous.disabled = shown === 0;
  next.disabled = shown >= total - 1;
  previous.hidden = next.hidden = total < 2;
  previewCaption.textContent = total > 1 ? `Page ${shown + 1} sur ${total}` : item.file.name;
  try {
    const jpeg = await engine.preview(item.key, shown, PREVIEW_LONG_SIDE, currentMark());
    const old = previewImage.src;
    previewImage.src = URL.createObjectURL(new Blob([jpeg], { type: "image/jpeg" }));
    previewImage.alt = `Aperçu de ${item.file.name}, page ${shown + 1}`;
    await previewImage.decode().catch(() => undefined);
    if (old) URL.revokeObjectURL(old);
    textError.textContent = "";
  } catch (error) {
    if (isTextError(error)) textError.textContent = explain(error);
    else if (items.includes(item)) {
      item.pages = 0;
      item.error = explain(error);
      select(usable()[0]?.key ?? null);
      renderFiles();
    }
  }
}

function turnPage(step: number) {
  const total = items.find(({ key }) => key === selected)?.pages ?? 0;
  const target = page + step;
  if (target < 0 || target >= total) return;
  page = target;
  void schedulePreview();
}

function renderStripes() {
  const line = `${cleanText() || "Zébrure"}   `;
  const row = line.repeat(Math.ceil(160 / line.length));
  stripes.replaceChildren(...Array.from({ length: 22 }, () => element("span", "", row)));
}

// Export

function invalidateResults() {
  revision++;
  resultUrls.forEach((url) => URL.revokeObjectURL(url));
  resultUrls = [];
  results.replaceChildren();
  status.textContent = "";
}

function setBusy(value: boolean) {
  busy = value;
  submit.disabled = value;
  picker.disabled = value;
  progress.hidden = !value;
  renderFiles();
}

function addResult(name: string, bytes: Uint8Array<ArrayBuffer>): HTMLAnchorElement {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  resultUrls.push(url);
  const link = element("a", "download");
  link.href = url;
  link.download = name;
  link.append(element("span", "name", name), element("span", "detail", formatSize(bytes.length)));
  const row = element("li", "");
  row.append(link);
  results.append(row);
  return link;
}

async function exportAll() {
  if (busy || waiting) return;
  if (items.some((item) => item.pages === 0 && !item.error)) {
    status.textContent = "Ouverture des documents…";
    waiting = true;
    await opening;
    waiting = false;
    status.textContent = "";
  }
  const documents = usable();
  if (documents.length === 0) {
    status.textContent = "Choisissez d'abord au moins un document.";
    picker.focus();
    return;
  }
  const mark = currentMark();
  if (!mark) {
    textError.textContent = "Écrivez le texte à afficher sur le document.";
    text.focus();
    return;
  }

  invalidateResults();
  const started = revision;
  setBusy(true);
  progress.max = documents.reduce((sum, { pages }) => sum + pages, 0);
  progress.value = 0;
  status.textContent = "Ajout du filigrane…";

  const groups =
    merge.checked && documents.length > 1
      ? [{ name: "Documents.pdf", documents }]
      : documents.map((item) => ({ name: item.file.name, documents: [item] }));
  const taken = new Set<string>();
  let failed = 0;
  let last: HTMLAnchorElement | null = null;
  for (const group of groups) {
    const before = progress.value;
    try {
      const bytes = await engine.export(group.documents, mark, () => progress.value++);
      if (revision !== started) break;
      last = addResult(outputName(group.name, taken), bytes);
    } catch (error) {
      if (isTextError(error)) {
        textError.textContent = explain(error);
        failed = groups.length;
        break;
      }
      failed++;
      progress.value = before + group.documents.reduce((sum, { pages }) => sum + pages, 0);
      const message = element("li", "error", `${group.name} : ${explain(error)}`);
      results.append(message);
    }
  }
  setBusy(false);

  if (revision !== started) {
    status.textContent = "Réglages modifiés pendant le traitement. Relancez l'ajout du filigrane.";
  } else {
    const done = groups.length - failed;
    if (done === 0) status.textContent = "Aucun PDF n'a pu être créé.";
    else if (groups.length === 1) {
      status.textContent = "Votre PDF est prêt.";
      last?.click();
    } else {
      status.textContent = failed
        ? `${done} PDF prêt${done > 1 ? "s" : ""}, ${failed} en échec.`
        : `Vos ${done} PDF sont prêts.`;
    }
  }
  if (previewWanted) void schedulePreview();
}

// Événements

picker.addEventListener("change", () => {
  addFiles(picker.files ?? []);
  picker.value = "";
});

function settingsChanged() {
  invalidateResults();
  textError.textContent = "";
  renderStripes();
  void schedulePreview();
}

text.addEventListener("input", settingsChanged);
text.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});
form.addEventListener("change", ({ target }) => {
  if (!(target instanceof HTMLInputElement)) return;
  if (target.name === "strength") settingsChanged();
  else if (target === merge) invalidateResults();
});

$("add-date").addEventListener("click", () => {
  const today = new Date().toLocaleDateString("fr-FR");
  const value = cleanText();
  if (!value.includes(today)) {
    const dated = value ? `${value}, ${today}` : today;
    if (dated.length > text.maxLength) {
      textError.textContent = "Il n'y a plus la place pour la date : raccourcissez le texte.";
      return;
    }
    text.value = dated;
    settingsChanged();
  }
  text.focus();
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void exportAll();
});
previous.addEventListener("click", () => turnPage(-1));
next.addEventListener("click", () => turnPage(1));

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

renderFiles();
renderStripes();
