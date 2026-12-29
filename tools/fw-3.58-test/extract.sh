#!/bin/bash
# extract.sh <PanoTrio dir> <out dir>: takes the real button / direction code out of the CoreS3 screen file (the drawing part needs a display)
S="$1"; O="$2"; mkdir -p "$O"; cp "$S/pano_remote.h" "$S/pano_vc.h" "$O/"
{ sed -n '/^static void psuDir(int d) {/,/^static void startEdited() {/p' "$S/pano_c3ui.h" | sed '$d'
  sed -n '/^static bool phoneJobBtn(int kind) {/,/^static void back() {/p' "$S/pano_c3ui.h" | sed '$d'
  echo 'static void tapPower() { switch (H_POUT) {'; grep -m1 'case H_POUT:' "$S/pano_c3ui.h"; echo '} }'; } > "$O/ui_part.h"
grep -q 'rmt::phone(ev)' "$S/PanoTrio.ino" && echo '#define HAS_PHONE 1' > "$O/has.h" || echo > "$O/has.h"
