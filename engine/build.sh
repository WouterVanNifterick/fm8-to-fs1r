#!/usr/bin/env bash
# FM8 to FS1R, by Wouter van Nifterick
# Builds src/engine/fs1r.wasm from FSVR (https://github.com/musicastudio/FSVR, GPL-3.0) and player.cpp.
#   EMSDK=<emsdk folder> engine/build.sh [a checkout of FSVR]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
commit="$(cat "$here/FSVR_COMMIT")"
work="$here/build"
mkdir -p "$work"
if [ ! -d "$work/fsvr/.git" ]; then git clone -q --no-checkout --no-tags "${1:-https://github.com/musicastudio/FSVR.git}" "$work/fsvr"; fi
git -C "$work/fsvr" cat-file -e "$commit" 2>/dev/null || git -C "$work/fsvr" fetch -q "${1:-origin}" "$commit"
git -C "$work/fsvr" checkout -q "$commit"
src="$work/fsvr/src"
em="${EMSDK:?set EMSDK to the emsdk folder}/upstream/emscripten"
emcc="$em/em++"; [ -f "$em/em++.bat" ] && emcc="$em/em++.bat"
common=(-std=c++20 -O3 -msimd128 -ffp-contract=off -fno-exceptions -fno-rtti -w "-I$src" -DFSVR_MATH=1)
files=("$here/player.cpp" "$src"/tonegen/{operator,channel}.cpp "$src"/engine/{render,controllers,fseq,midi,notes}.cpp
  "$src"/presets/{patch,rom}.cpp "$src"/device/device.cpp "$src"/math/fastmath.cpp "$src"/kernel/{tonegen,dispatch}.cpp
  "$src"/effects/host/*.cpp "$src"/effects/*.cpp "$src"/filters/*.cpp "$src"/modulators/modulators.cpp "$src"/fs1r/rom_tables.cpp)
objects=()
compile() {
  objects+=("$work/$1.o")
  [ "$work/$1.o" -nt "$2" ] && return 0
  "$emcc" "${common[@]}" "${@:3}" -c "$2" -o "$work/$1.o" &
  while [ "$(jobs -rp | wc -l)" -ge "${JOBS:-4}" ]; do wait -n; done
}
for file in "${files[@]}"; do name="${file#"$src/"}"; compile "$(basename "$(dirname "$name")")_$(basename "$file" .cpp)" "$file"; done
for file in bank_kernel table group_kernel; do compile "isa_$file" "$src/kernel/isa/$file.cpp" -DFSVR_ISA=0; done
wait
"$emcc" "${common[@]}" "${objects[@]}" -sSTANDALONE_WASM --no-entry -sALLOW_MEMORY_GROWTH -sINITIAL_MEMORY=33554432 -sERROR_ON_UNDEFINED_SYMBOLS=0 -Wl,--gc-sections -o "$work/fs1r.wasm"
mkdir -p "$here/../src/engine"
cp "$work/fs1r.wasm" "$here/../src/engine/fs1r.wasm"
ls -l "$here/../src/engine/fs1r.wasm"
