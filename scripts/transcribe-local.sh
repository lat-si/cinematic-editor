#!/usr/bin/env bash
# Offline word-timed transcript with whisper.cpp (no API key needed). For voiceover / interviews.
# Usage: scripts/transcribe-local.sh <audio> <out transcript.json> [language] ["prompt with names/jargon"]
set -euo pipefail
export PATH="/opt/homebrew/bin:$PATH"
cd "$(dirname "$0")/.."
src="$1"; out="$2"; lang="${3:-en}"; prompt="${4:-}"
model="models/ggml-large-v3-turbo-q5_0.bin"
[[ -f "$model" ]] || { echo "Missing $model"; exit 1; }
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
ffmpeg -nostdin -loglevel error -y -i "$src" -vn -ac 1 -ar 16000 -c:a pcm_s16le "$tmp/a.wav"
whisper-cli -m "$model" -f "$tmp/a.wav" -l "$lang" -ml 1 -sow -ojf --dtw large.v3.turbo \
  ${prompt:+--prompt "$prompt"} -of "$tmp/out" -np >/dev/null 2>"$tmp/log" || { cat "$tmp/log"; exit 1; }
node -e '
const fs = require("fs");
const j = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const words = j.transcription
  .map(s => ({ text: s.text.trim(), start: s.offsets.from / 1000, end: s.offsets.to / 1000 }))
  .filter(w => w.text && !/^\[.*\]$/.test(w.text));
fs.writeFileSync(process.argv[2], JSON.stringify({ language: j.result?.language, engine: "whisper.cpp large-v3-turbo",
  text: words.map(w => w.text).join(" "), words }, null, 2));
console.log(process.argv[2] + ": " + words.length + " words");
' "$tmp/out.json" "$out"
