# Cinematic editor

A Remotion template that turns raw footage plus a music track into a finished cinematic edit
in **your** style. The style is measured from your own videos, with chosen aspects borrowed
from inspiration refs.

## How it works
1. **Your refs** go in `References/mine/`. These are your own finished videos, stills and tracks.
2. **Inspiration** goes in `References/inspo/`. These are other people's work you want to borrow from.
3. `node scripts/analyze-refs.mjs` measures both buckets:
   - pacing: shot lengths, how much it speeds up, how often cuts land on the beat
   - grade: black/white point, exposure, saturation, warmth, split-tone
   - letterbox and fps
   - grain and vignette
   - loudness

   It prints a mine-vs-inspo comparison.
4. Pick what to borrow in `style/blend.json`. That's 0–1 per aspect, plus exact overrides and title fonts. `node scripts/build-style.mjs` then writes `style/style.json`, the house defaults.
5. `bash scripts/new-edit.sh <id> Footage/<folder> --music Music/<track>.wav` prepares the footage:
   - working copies
   - each clip's best moments
   - the song's beats, hits and sections
   - a first beat-synced assembly in `projects/<id>/edit.json`
6. Refine `edit.json`, preview with `npx remotion studio`, then render with `bash scripts/render.sh <id>`. Every clip is automatically graded toward your house look, and the output is mastered to your loudness target.
7. `node scripts/check-render.mjs <id>` measures the render against the style.

With Claude Code, just ask. The `cinematic-style` and `cinematic-edit` skills in `.claude/skills/` run the whole workflow.

```bash
npm install
node scripts/analyze-refs.mjs
bash scripts/new-edit.sh trip Footage/trip --music Music/song.wav
npx remotion studio
bash scripts/render.sh trip
node scripts/check-render.mjs trip
```

**Needs:** Node 20+ and ffmpeg. Homebrew's ffmpeg is recommended, because it includes zscale for HDR iPhone footage.
Voiceover transcription is optional. It needs `whisper-cpp` and `models/ggml-large-v3-turbo-q5_0.bin`.
Originals in `Footage/`, `References/` and `Music/` are only ever read, and media files are not committed.
