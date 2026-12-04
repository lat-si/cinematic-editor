#!/usr/bin/env bash
# Prepare a new cinematic edit. Originals are only read.
# Usage: scripts/new-edit.sh <id> <Footage/folder-or-clips...> [--music Music/track.wav] [--vo voice.wav] [--prompt "names"] [--length 45] [--4k]
# Then: write projects/<id>/edit.json -> npx remotion studio -> bash scripts/render.sh <id>
set -euo pipefail
export PATH="/opt/homebrew/bin:$PATH"
cd "$(dirname "$0")/.."
[[ -f style/style.json ]] || node scripts/build-style.mjs
[[ -L public/media ]] || { mkdir -p Working public; ln -sfn ../Working public/media; }
[[ -L public/music ]] || { mkdir -p Music; ln -sfn ../Music public/music; }
[[ -L public/brand ]] || { mkdir -p Brand; ln -sfn ../Brand public/brand; }
[[ -f Brand/sfx/whoosh.wav ]] || bash scripts/make-sfx.sh >/dev/null
node scripts/prep-footage.mjs "$@"
