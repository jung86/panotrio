#!/bin/bash
# run.sh <PanoTrio source dir> [-v]
H="$(cd "$(dirname "$0")" && pwd)"; B="$(mktemp -d)"; bash "$H/extract.sh" "$1" "$B" && cp "$H/stub.h" "$B/" && g++ -std=gnu++17 -O1 -w -I"$B" -I"$H/inc" -o "$B/t" "$H/test.cpp" && "$B/t" $2; R=$?; rm -rf "$B"; exit $R
