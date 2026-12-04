---
name: cinematic-style
description: Build or update the house cinematic style from reference videos. Measures the user's own refs (References/mine) and inspiration refs (References/inspo), then blends chosen aspects of the inspiration into the user's style (style/style.json + style/STYLE.md). Use when the user adds, removes or changes reference clips, says "update my style", "use this as inspo", "take the colour/pacing/titles from this", or before the first edit in a fresh checkout.
---

# Cinematic style from references

Two buckets of references, and they are not equal:
- **`References/mine/`** is the user's own work. It is the base style and their identity. It always wins unless they say otherwise.
- **`References/inspo/`** is other people's work. Borrow **specific aspects** from it. Never take over the whole look.

Each bucket takes videos, stills (frames or photos) and music tracks. Subfolders are fine.

## Hard rules
- **Only read the references.** Never modify, move or re-encode anything in `References/`.
- **Borrow techniques, not content.** Don't copy inspo footage, title wording, logos, watermarks, handles or music into an edit. Take the measurable craft: pacing, grade, texture, framing, transitions and type treatment.
- **Ask before borrowing.** The user decides which aspects come from inspo. If they've already said (for example "I like their colour"), do that and don't ask again.
- If the refs are in Google Drive, download them with the Drive connector into the right bucket. Don't ask the user to move files by hand.

## Steps
1. **Measure.** Run `node scripts/analyze-refs.mjs`. It caches results, so add `--force` to redo everything.
   - Per ref, it writes `analysis/refs/<bucket>/<name>.json` and `<name>_sheet.jpg`.
   - Per bucket, it writes `analysis/profile_mine.json` and `analysis/profile_inspo.json`.
   - It then rebuilds `style/style.json` and prints a mine / inspo / final table, plus **"Biggest differences"**.
2. **Look.** Open every `_sheet.jpg` (and still) in both buckets. Note what the numbers can't capture:
   - framing and composition (wide vs tight, centred vs thirds, negative space)
   - camera movement (locked off, gimbal glide, handheld, push-ins)
   - transitions actually used (hard cuts, dissolves, whips, flash frames, match cuts)
   - title typography (serif or sans, tracking, case, placement, how long titles hold)
   - subject matter rhythm (wide → medium → detail patterns), speed ramps and slow-mo
   - sound design, if the clips have audio (risers, impacts, natural sound, silence before drops)
3. **Sanity-check the numbers against the sheets.** The analysis is approximate:
   - **Shot detection** under-counts dissolves and over-counts strobe or flash cuts.
   - **cutsOnBeat** only means something next to `cutsOnBeatByChance`. For example, 0.8 vs 0.35 = clearly cut to the beat.
   - **Grain** is unreliable on heavily compressed social downloads.
   - **Vignette** depends on the subject.

   If a number is clearly wrong, override it in `blend.json` and say why in `notes`.
4. **Write `style/STYLE.md`** (create or update it). Use these sections:
   - **Your style**: what makes their work theirs. Be concrete, with numbers from the table.
   - **Inspiration**: what each inspo ref does well.
   - **The blend**: what we keep from theirs, what we take from inspo, what we skip and why.
   - **Edit rules**: rules the edit skill follows. Examples: "open on a 4+ s wide with a push-in", "titles: Cormorant, tracked 0.3em, upper, hold 2.5 s", "flash cuts only on the two biggest accents".

   Write it like the Yahya `STYLE_BREAKDOWN.md`: short, measured and specific.
5. **Propose the blend.** Show the user a short table built from the comparison: aspect / yours / inspo / proposal.
   - Lead with the biggest differences.
   - Keep the question short. Ask "which of these do you want from the inspo?" and offer a recommended default.
6. **Set `style/blend.json`:**
   - `inspo` sets how much of each aspect to take from inspo. 0 = all mine, 1 = all inspo, 0.3–0.6 = a lean toward it.
     - Aspects: `format` (either/or, flips at 0.5), `pacing`, `look` (grade), `texture` (grain/vignette/softness), `transitions`, `audio`.
   - `overrides` pins exact values in the same shape as `style.json`. Use it for anything the analysis can't measure:
     - `{"texture": {"halation": 0.2}}`
     - `{"format": {"letterbox": 2.39}}`
     - `{"look": {"saturation": 0.3}}`
   - `type` is the title typography:
     - `titleFont` and `bodyFont`: pick from Bebas Neue, Cormorant Garamond, Inter, Playfair Display, Instrument Serif, Space Grotesk, DM Mono, Fraunces, Syne, Manrope, Oswald.
     - Also `titleWeight`, `titleCase` (`upper`/`none`), `titleTracking` (em) and `subtitleFont`.
     - To add a font, add it to `src/theme.ts`.
   - `notes` holds the edit rules from STYLE.md as one-liners. The edit skill reads them.
7. **Rebuild.** Run `node scripts/build-style.mjs` and show the final table.
   - If there's an edit in `projects/`, offer to render a 5-second sample of an existing project. Use `npx remotion still <id> out.jpg --frame=N` for a quick look at the new grade.

## What the measurements mean (style.json)
- **`format`**
  - `aspect`: the canvas.
  - `letterbox`: bars inside the canvas, e.g. 2.39 inside 16:9. Detected from baked-in bars.
  - `fps`.
- **`pacing`**
  - `medianShot`, `shortShot` (p10), `longShot` (p90), and `firstShot` (how long the opener holds).
  - `acceleration`: median shot length in the first third ÷ the last third. Above 1 means it builds.
  - `beatSync`: how much more often cuts land on beats than chance would, from 0 to 1. At ≥ 0.4, edits snap cuts to beats.
- **`look`** is the target the grade-match pulls every clip toward:
  - `blackPoint` and `whitePoint`: the 1st and 99th luma percentiles. A lifted black point gives a filmic fade; a lower white point gives rolled-off highlights.
  - `midtone` (exposure), `saturation`, `warmth` (R−B in the midtones).
  - `shadowTint` and `highlightTint`: the split-tone, as RGB offsets from neutral.
- **`texture`**: grain, vignette and softness, all 0–1 render strengths. `halation` can only be set by override.
- **`transitions`**: `dipsPerMinute`, plus whether films open from and end on black.
- **`audio`**: the loudness target the render is mastered to (`lufs`).
