export function byId<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id} manque dans la page`);
  return found as T;
}

type Options = Partial<Record<"class" | "text" | "label", string>>;

export function create<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  { class: className, text, label }: Options = {},
  ...children: Node[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  if (label) node.setAttribute("aria-label", label);
  node.append(...children);
  return node;
}

export function button(options: Options, onClick: () => void): HTMLButtonElement {
  const node = create("button", options);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

/** Affiche une image produite par le moteur et libère la précédente. */
export async function showJpeg(image: HTMLImageElement, jpeg: Uint8Array<ArrayBuffer>) {
  const old = image.src;
  image.src = URL.createObjectURL(new Blob([jpeg], { type: "image/jpeg" }));
  await image.decode().catch(() => undefined);
  if (old.startsWith("blob:")) URL.revokeObjectURL(old);
}
