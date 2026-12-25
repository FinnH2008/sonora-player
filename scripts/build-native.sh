#!/usr/bin/env bash
# Übersetzt better-sqlite3 samt SQLite und für die App auch die Brücke zu Node.
#
#   scripts/build-native.sh arm64-v8a x86_64   für die App
#   scripts/build-native.sh host               für die Tests auf diesem Rechner
# Vorher: node scripts/fetch-node.mjs
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
source="$root/node_modules/better-sqlite3"
work="$root/build/sqlite"
# Dieselben Schalter wie im Paket, aus dessen eigener Liste.
mapfile -t defines < <(grep -oE "'(HAVE|SQLITE)_[^']+'" "$source/deps/defines.gypi" | tr -d "'" | sed 's/^/-D/')

build() { # Ordner, CC, CXX, Node-Header, Ziel, weitere Linker-Schalter
  local dir="$work/$1" cc="$2" cxx="$3" include="$4" out="$5"
  shift 5
  mkdir -p "$dir" "$(dirname "$out")"
  "$cc" -O2 -fPIC -w "${defines[@]}" -c "$source/deps/sqlite3/sqlite3.c" -o "$dir/sqlite3.o"
  "$cxx" -std=c++20 -O2 -fPIC -w -fvisibility=hidden -DBUILDING_NODE_EXTENSION -DNODE_GYP_MODULE_NAME=better_sqlite3 \
    -I"$include" -I"$source/deps/sqlite3" -c "$source/src/better_sqlite3.cpp" -o "$dir/better_sqlite3.o"
  "$cxx" -shared -o "$out" "$dir/better_sqlite3.o" "$dir/sqlite3.o" -Wl,-Bsymbolic "$@"
  ls -l "$out"
}

for target in "$@"; do
  if [ "$target" = host ]; then
    build host cc c++ "$root/build/node-host/include/node" "$work/host/better_sqlite3.node"
    continue
  fi
  case "$target" in
    arm64-v8a) triple=aarch64-linux-android ;;
    x86_64) triple=x86_64-linux-android ;;
    *) echo "Unbekannt: $target" >&2; exit 1 ;;
  esac
  bin="${ANDROID_HOME:?ANDROID_HOME fehlt}/ndk/27.2.12479018/toolchains/llvm/prebuilt/linux-x86_64/bin"
  libs="$root/app/src/main/jniLibs/$target"
  build "$target" "$bin/${triple}24-clang" "$bin/${triple}24-clang++" "$root/build/node/include/node" \
    "$libs/libbetter_sqlite3.so" -s -L"$libs" -lnode
  "$bin/${triple}24-clang++" -std=c++17 -O2 -fPIC -shared -s -I"$root/build/node/include/node" \
    -o "$libs/libsonora.so" "$root/native/bridge.cpp" -L"$libs" -lnode -llog
  cp "$bin/../sysroot/usr/lib/$triple/libc++_shared.so" "$libs/"
done
