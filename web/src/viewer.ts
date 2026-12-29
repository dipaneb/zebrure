import { byId, button, create, showJpeg } from "./dom";
import { describeNotices, explain } from "./messages";
import { isAborted, Priority, type Pool } from "./pool";
import type { Level, MarkOptions } from "./protocol";

const PREVIEW_LONG_SIDE = 1400;
const THUMBNAIL_LONG_SIDE = 260;
/** Les vignettes attendent une pause dans la frappe ; la grande page, non. */
const THUMBNAIL_DELAY_MS = 350;

export interface PageRef {
  key: number;
  page: number;
  name: string;
  pages: number;
}

interface Thumbnail {
  ref: PageRef;
  node: HTMLButtonElement;
  image: HTMLImageElement;
  visible: boolean;
  fresh: boolean;
}

interface Hooks {
  mark: () => MarkOptions | null;
  quality: () => Level;
  /** Le document ne peut pas être rendu. */
  onFailure: (key: number, error: unknown) => void;
  /** Le texte du filigrane est refusé (ou de nouveau accepté si `null`). */
  onTextError: (error: unknown) => void;
  isTextError: (error: unknown) => boolean;
}

const sameRef = (a: PageRef | null, b: PageRef | null) => a?.key === b?.key && a?.page === b?.page;

/** La grande page, la bande de vignettes et l'agrandissement. */
export class Viewer {
  #blank = byId("blank");
  #preview = byId("preview");
  #image = byId<HTMLImageElement>("preview-image");
  #caption = byId("preview-caption");
  #notice = byId("preview-notice");
  #previous = byId<HTMLButtonElement>("previous");
  #next = byId<HTMLButtonElement>("next");
  #compare = byId<HTMLButtonElement>("compare");
  #strip = byId("strip");
  #dialog = byId<HTMLDialogElement>("zoom");
  #zoomImage = byId<HTMLImageElement>("zoom-image");
  #zoomStatus = byId("zoom-status");

  #thumbnails: Thumbnail[] = [];
  #current: PageRef | null = null;
  /** Tant que l'utilisateur n'a pas choisi de page, on montre la première de la liste. */
  #chosen = false;
  #original = false;
  #wanted = false;
  #running = false;
  #thumbnailWork = new AbortController();
  #zoomWork = new AbortController();
  #timer = 0;
  #observer = new IntersectionObserver((entries) => this.#onVisibility(entries), { rootMargin: "300px" });

  constructor(
    private readonly pool: Pool,
    private readonly hooks: Hooks,
  ) {
    this.#previous.addEventListener("click", () => this.#step(-1));
    this.#next.addEventListener("click", () => this.#step(1));
    this.#compare.addEventListener("click", () => this.#toggleOriginal());
    byId("enlarge").addEventListener("click", () => void this.#zoom());
    this.#image.addEventListener("click", () => void this.#zoom());
    this.#dialog.addEventListener("close", () => this.#zoomWork.abort());
    this.#dialog.addEventListener("click", ({ target }) => {
      if (target === this.#dialog) this.#dialog.close();
    });
    this.#strip.addEventListener("keydown", (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      this.#step(step);
      this.#currentThumbnail()?.node.focus();
    });
  }

  /** Reçoit toutes les pages, dans l'ordre de sortie. */
  setPages(refs: PageRef[]) {
    const known = new Map(this.#thumbnails.map((t) => [`${t.ref.key}/${t.ref.page}`, t]));
    this.#thumbnails = refs.map((ref) => {
      const id = `${ref.key}/${ref.page}`;
      const existing = known.get(id);
      known.delete(id);
      if (!existing) return this.#createThumbnail(ref);
      existing.ref = ref;
      return existing;
    });
    for (const { node, image } of known.values()) {
      this.#observer.unobserve(node);
      URL.revokeObjectURL(image.src);
    }
    this.#strip.replaceChildren(...this.#thumbnails.map(({ node }) => node));
    this.#strip.hidden = refs.length < 2;

    const still = refs.find((ref) => sameRef(ref, this.#current));
    if (!still) this.#chosen = false;
    if (still && (this.#chosen || still === refs[0])) {
      this.#current = still;
      this.#renderControls();
    } else {
      this.#show(refs[0] ?? null);
    }
  }

  showDocument(key: number) {
    const first = this.#thumbnails.find(({ ref }) => ref.key === key);
    if (first) this.#choose(first.ref);
  }

  get currentKey(): number | null {
    return this.#current?.key ?? null;
  }

  #choose(ref: PageRef) {
    this.#chosen = true;
    this.#show(ref);
  }

  #show(ref: PageRef | null) {
    this.#current = ref;
    this.#blank.hidden = ref !== null;
    this.#preview.hidden = ref === null;
    this.#notice.textContent = "";
    this.#renderControls();
    this.#currentThumbnail()?.node.scrollIntoView({ block: "nearest", inline: "nearest" });
    void this.#refresh();
  }

  /** Le texte ou l'intensité a changé. */
  markChanged() {
    void this.#refresh();
    this.#thumbnailWork.abort();
    this.#thumbnailWork = new AbortController();
    for (const thumbnail of this.#thumbnails) thumbnail.fresh = false;
    clearTimeout(this.#timer);
    this.#timer = window.setTimeout(() => this.#renderThumbnails(), THUMBNAIL_DELAY_MS);
  }

  // Grande page

  /** Un seul rendu à la fois ; pendant la frappe, seul le dernier état compte. */
  async #refresh() {
    this.#wanted = true;
    if (this.#running) return;
    this.#running = true;
    while (this.#wanted) {
      this.#wanted = false;
      await this.#renderPage();
    }
    this.#running = false;
  }

  async #renderPage() {
    const ref = this.#current;
    if (!ref) return;
    const mark = this.#original ? null : this.hooks.mark();
    try {
      const sheet = await this.pool.preview(ref.key, ref.page, PREVIEW_LONG_SIDE, mark, {
        priority: Priority.View,
      });
      if (!sameRef(ref, this.#current)) return;
      this.#image.width = sheet.widthPx;
      this.#image.height = sheet.heightPx;
      await showJpeg(this.#image, sheet.jpeg);
      this.#image.alt = `Aperçu de ${ref.name}, page ${ref.page + 1}`;
      this.#notice.textContent = describeNotices(sheet.notices);
      if (mark) this.hooks.onTextError(null);
    } catch (error) {
      if (isAborted(error)) return;
      if (this.hooks.isTextError(error)) this.hooks.onTextError(error);
      else this.hooks.onFailure(ref.key, error);
    }
  }

  #renderControls() {
    const index = this.#thumbnails.findIndex(({ ref }) => sameRef(ref, this.#current));
    const last = this.#thumbnails.length - 1;
    this.#previous.hidden = this.#next.hidden = last < 1;
    this.#previous.disabled = index <= 0;
    this.#next.disabled = index >= last;
    for (const { node, ref } of this.#thumbnails) {
      const active = sameRef(ref, this.#current);
      node.setAttribute("aria-current", String(active));
      node.tabIndex = active ? 0 : -1;
    }
    const ref = this.#current;
    if (!ref) return;
    this.#caption.textContent =
      ref.pages > 1 ? `${ref.name}, page ${ref.page + 1} sur ${ref.pages}` : ref.name;
  }

  #step(step: number) {
    const index = this.#thumbnails.findIndex(({ ref }) => sameRef(ref, this.#current));
    const target = this.#thumbnails[index + step];
    if (target) this.#choose(target.ref);
  }

  #toggleOriginal() {
    this.#original = !this.#original;
    this.#compare.setAttribute("aria-pressed", String(this.#original));
    void this.#refresh();
  }

  // Vignettes

  #currentThumbnail() {
    return this.#thumbnails.find(({ ref }) => sameRef(ref, this.#current));
  }

  #createThumbnail(ref: PageRef): Thumbnail {
    const image = create("img");
    image.alt = "";
    const node = button({ class: "thumbnail", label: `${ref.name}, page ${ref.page + 1}` }, () =>
      this.#choose(thumbnail.ref),
    );
    node.append(image);
    const thumbnail: Thumbnail = { ref, node, image, visible: false, fresh: false };
    this.#observer.observe(node);
    return thumbnail;
  }

  #onVisibility(entries: IntersectionObserverEntry[]) {
    for (const { target, isIntersecting } of entries) {
      const thumbnail = this.#thumbnails.find(({ node }) => node === target);
      if (thumbnail) thumbnail.visible = isIntersecting;
    }
    this.#renderThumbnails();
  }

  #renderThumbnails() {
    const { signal } = this.#thumbnailWork;
    const mark = this.hooks.mark();
    for (const thumbnail of this.#thumbnails) {
      if (!thumbnail.visible || thumbnail.fresh) continue;
      thumbnail.fresh = true;
      const { key, page } = thumbnail.ref;
      this.pool
        .preview(key, page, THUMBNAIL_LONG_SIDE, mark, { priority: Priority.Thumbnail, signal })
        // Si l'essai échoue, la grande page expliquera pourquoi.
        .then(({ jpeg }) => showJpeg(thumbnail.image, jpeg), () => undefined);
    }
  }

  // Agrandissement

  /** Montre la page exactement telle qu'elle sera exportée. */
  async #zoom() {
    const ref = this.#current;
    const mark = this.hooks.mark();
    if (!ref) return;
    this.#zoomWork = new AbortController();
    const { signal } = this.#zoomWork;
    this.#zoomImage.hidden = true;
    this.#zoomStatus.textContent = "Préparation de la page…";
    this.#dialog.showModal();
    try {
      const options = { priority: Priority.View, signal };
      const sheet = mark
        ? await this.pool.stamp(ref.key, ref.page, mark, this.hooks.quality(), options)
        : await this.pool.preview(ref.key, ref.page, 2400, null, options);
      this.#zoomImage.width = sheet.widthPx;
      this.#zoomImage.height = sheet.heightPx;
      this.#zoomImage.alt = `${ref.name}, page ${ref.page + 1}, taille réelle`;
      await showJpeg(this.#zoomImage, sheet.jpeg);
      this.#zoomImage.hidden = false;
      this.#zoomStatus.textContent = mark
        ? `Résultat final, ${sheet.widthPx} × ${sheet.heightPx} pixels`
        : "Page sans filigrane : écrivez d'abord un texte";
    } catch (error) {
      if (!isAborted(error)) this.#zoomStatus.textContent = explain(error);
    }
  }
}
