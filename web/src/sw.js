// Garde une copie du site pour qu'il fonctionne sans connexion. Complété à la
// compilation par vite.config.ts. Ne voit jamais les documents, qui ne passent
// par aucune requête.
const CACHE = "zebrure-__VERSION__";
const FILES = "__FILES__";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(["./", ...FILES])));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(names.filter((n) => n.startsWith("zebrure-") && n !== CACHE).map((n) => caches.delete(n))),
    ),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  // La page vient du réseau quand il répond, pour profiter des mises à jour.
  // Les autres fichiers portent une empreinte dans leur nom : la copie suffit.
  // `Vary` ne compte pas : ces fichiers sont les mêmes pour toute demande.
  const saved = (key) => caches.match(key, { ignoreVary: true });
  event.respondWith(
    request.mode === "navigate"
      ? fetch(request).catch(() => saved("./"))
      : saved(request).then((hit) => hit ?? fetch(request)),
  );
});
