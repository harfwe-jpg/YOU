#!/usr/bin/env bash
# Compila el crate WASM y lo embebe en src/engine/you_graph_wasm.ts.
# Requisitos: rustup + target wasm32-unknown-unknown (rustup target add wasm32-unknown-unknown).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

cargo build \
  --manifest-path "$ROOT/wasm/you-graph/Cargo.toml" \
  --target wasm32-unknown-unknown \
  --release

node "$ROOT/scripts/embed-wasm.mjs"
