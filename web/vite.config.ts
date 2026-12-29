import { defineConfig, type Plugin } from "vite";

// GitHub Pages ne permet pas d'envoyer d'en-têtes HTTP : la politique passe
// par une balise. `connect-src 'self'` interdit à la page, et au worker qui en
// hérite (voir engine.ts), de joindre un autre site.
const policy = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  // `blob:` pour le point d'entrée, 'self' pour le module qu'il importe.
  "worker-src blob: 'self'",
  "connect-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' blob:",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

const contentSecurityPolicy: Plugin = {
  name: "content-security-policy",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: policy },
      injectTo: "head-prepend",
    },
  ],
};

export default defineConfig({
  // Chemins relatifs : le site marche à la racine comme dans un sous-dossier.
  base: "./",
  plugins: [contentSecurityPolicy],
  worker: { format: "es" },
  build: { target: "es2022", assetsInlineLimit: 0, modulePreload: { polyfill: false } },
});
