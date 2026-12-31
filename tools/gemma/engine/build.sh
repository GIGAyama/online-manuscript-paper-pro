#!/bin/bash
# 推論エンジンを作る。relaxed SIMD が使えるブラウザ用と、使えないブラウザ用の 2 つ。
set -e; cd "$(dirname "$0")"
F="--target=wasm32 -O3 -nostdlib -fno-builtin-memset -msimd128 -mbulk-memory -Wall -Wno-unused-function -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=1048576 -Wl,--max-memory=268435456 -Wl,-z,stack-size=65536 -Wl,--strip-all"
clang $F -mrelaxed-simd -o engine-relaxed.wasm engine.c
clang $F -o engine-simd.wasm engine.c
ls -la *.wasm
