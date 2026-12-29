#!/usr/bin/env bash
# Compile le moteur Rust en WebAssembly dans web/src/engine.
set -euo pipefail
cd "$(dirname "$0")/../.."

wanted=$(sed -n 's/^wasm-bindgen = "=\(.*\)"$/\1/p' crates/zebrure-wasm/Cargo.toml)
found=$(wasm-bindgen --version 2>/dev/null | cut -d' ' -f2 || true)
if [ "$found" != "$wanted" ]; then
  echo "wasm-bindgen $wanted est nécessaire (trouvé : ${found:-aucun})." >&2
  echo "cargo install wasm-bindgen-cli --version $wanted --locked" >&2
  exit 1
fi

# SIMD : pris en charge par tous les navigateurs depuis 2023.
RUSTFLAGS="-C target-feature=+simd128" cargo build --locked --release --target wasm32-unknown-unknown -p zebrure-wasm
rm -rf web/src/engine
wasm-bindgen --target web --out-dir web/src/engine --out-name zebrure \
  target/wasm32-unknown-unknown/release/zebrure_wasm.wasm
# Seulement les extensions que rustc active par défaut : --all-features produit
# un encodage que les navigateurs actuels refusent.
web/node_modules/.bin/wasm-opt -O3 --strip-producers \
  --enable-bulk-memory --enable-bulk-memory-opt --enable-mutable-globals \
  --enable-nontrapping-float-to-int --enable-sign-ext --enable-reference-types \
  --enable-simd --enable-multivalue --enable-call-indirect-overlong \
  web/src/engine/zebrure_bg.wasm -o web/src/engine/zebrure_bg.wasm
