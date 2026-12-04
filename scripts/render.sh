#!/usr/bin/env bash
# Render an edit and master its loudness to the house target (style.json -> audio.lufs).
# Usage: scripts/render.sh <id> [extra remotion args...]   -> done/<id>_<format>.mp4
set -euo pipefail
export PATH="/opt/homebrew/bin:$PATH"
cd "$(dirname "$0")/.."
id="$1"; shift || true
fmt=$(node -e 'const e=require("./projects/'"$id"'/edit.json"),s=require("./style/style.json");console.log((e.format??s.format.aspect).replace(":","x"))')
lufs=$(node -e 'console.log(require("./style/style.json").audio?.lufs ?? -14)')
mkdir -p Working/renders done
raw="Working/renders/${id}_raw.mp4"; out="done/${id}_${fmt}.mp4"
npx remotion render "$id" "$raw" "$@"
# two-pass loudnorm on the mix; video stream is copied untouched
stats=$(ffmpeg -nostdin -hide_banner -i "$raw" -af "loudnorm=I=${lufs}:TP=-1.0:LRA=11:print_format=json" -f null - 2>&1 | sed -n '/^{/,/^}/p')
if [[ -n "$stats" ]]; then
  g() { echo "$stats" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[process.argv[1]]))' "$1"; }
  ffmpeg -nostdin -hide_banner -loglevel error -y -i "$raw" -c:v copy -af \
    "loudnorm=I=${lufs}:TP=-1.0:LRA=11:measured_I=$(g input_i):measured_TP=$(g input_tp):measured_LRA=$(g input_lra):measured_thresh=$(g input_thresh):offset=$(g target_offset):linear=true,aresample=48000" \
    -c:a aac -b:a 320k -movflags +faststart "$out"
else
  cp "$raw" "$out"
fi
echo "$out"
