---
name: cinematic-edit
description: Edit footage into a finished cinematic video in the house style (style/style.json + style/STYLE.md, built from the user's own refs plus borrowed inspiration). Beat-synced cuts, auto grade-match to the house look, letterbox, grain/halation, speed ramps, cinematic titles, music + optional voiceover. Use for every new cinematic edit, e.g. "edit this footage", "make a film from Footage/trip", "cut this to the song".
---

# Cinematic edit

The house style lives in `style/style.json` (measured) and `style/STYLE.md` (rules in words).
Read both before every edit. If `References/` changed since `style.json` was built, or `STYLE.md` is missing, run the **cinematic-style** skill first.
For each video, reuse the template and write a new `projects/<id>/edit.json`.

## Hard rules
- **Never modify, move or delete originals** in `Footage/`, `References/` or `Music/`. Everything reads them and writes to `Working/`.
- **The user's style comes first.** Follow `STYLE.md` and `style.notes`. Only borrow what `blend.json` says to borrow.
- **Music must be the user's own or licensed.** Never pull a track from an inspo ref.
- If the voiceover or interview has voice, keep the real voice. Clean it up only.
- **API keys:** ask the user to set them as environment variables. Never ask them to paste a key in chat.
- **Export** goes to `done/<id>_<WxH aspect>.mp4`, mastered to `style.audio.lufs`.

## Pipeline
1. **Prepare.** This takes about 15s per clip plus a minute for the music:

   `bash scripts/new-edit.sh <id> Footage/<folder> --music Music/<track>.wav [--vo <voice.wav> --prompt "names"] [--length 45] [--4k]`

   It writes:
   - working copies in `Working/<id>/`. HDR iPhone/Log footage is tone-mapped if ffmpeg has zscale.
   - `projects/<id>/clips.tsv`, listing each clip's duration and **best windows** (steady, sharp, well exposed) as in–out times.
   - `beats.tsv`: BPM, energy **sections**, **accents** (hits) and downbeats.
   - contact sheets in `analysis/<id>/<clip>_sheet.jpg`
   - a **first assembly** `edit.json`. This is only a starting point: rewrite it.
2. **Look at the footage.** Open every contact sheet. For each clip, note:
   - what it is: wide/establishing, medium, detail/texture, people, motion
   - its best moment, taking the times from `clips.tsv`
   - anything unusable: blur, missed focus, accidental frames
3. **Plan the structure against the music,** using the `beats.tsv` sections:
   - **Open:** low energy. The film opens from black on a long establishing shot of `style.pacing.firstShot`+ seconds with a slow push-in. The title lands on a downbeat.
   - **Build:** shot lengths come down toward `medianShot`. Alternate wide → medium → detail, and don't put two similar framings back to back.
   - **Peak** (the `high` section): shots near `shortShot`. Cut on the beat, and put the 1–3 strongest **accents** on flash cuts, whips or impacts. Ramps work here.
   - **Resolve:** shots go long again (`longShot`). Use a dissolve or blur, then a slow-mo hold, then fade to black (`ending.toBlack`).
   - Respect `style.pacing.acceleration`. Above 1 means the edit tightens as it goes.
4. **Write `edit.json`** (reference below). Count shot lengths in `beats` when there's music: 2, 4 or 8 beats per shot, landing on downbeats for section changes.
5. **Check:** run `npx tsc -p .` and `npx remotion compositions`. Then grab stills of key frames to check the grade, titles and framing:

   `npx remotion still <id> analysis/<id>/f.jpg --frame=N`
6. **Render:** run `bash scripts/render.sh <id>`. It takes roughly 5–15s per second of film at 1080p, and halation doubles it.
7. **Verify before showing the user.** Run `node scripts/check-render.mjs <id>`. It prints render vs target for shot length, cuts on beat, black/white point, midtone, saturation, warmth, vignette and loudness, and writes `analysis/<id>/render_sheet.jpg`. Then:
   - Open the sheet. Check for flash frames you didn't intend, black gaps, wrongly framed reframes, titles clashing with bright areas, and letterbox bars covering faces.
   - Fix anything the checker flags with a `!`. Use `grade.exposure`, `grade.match`, `grade.saturation`, or per-shot `grade`.
   - Tell the user plainly what you checked and what you couldn't, for example how the SFX and music feel to a listener.

## edit.json reference
Types are in `src/types.ts`. Shot `in` times are seconds **inside the clip**. Title `at` and voiceover `at` are seconds **on the finished film**.

**Top level:**
- `format`: `16:9` | `9:16` | `4:5` | `1:1` | `4:3`
- `resolution`: `"1080"` | `"4k"`
- `fps`
- `letterbox`: e.g. 2.39, or `null` for open frame. It defaults to the style.
- `music`: `{src: "music/<file>", start, volume, fadeIn, fadeOut, duckDb}`. `start` is where in the track the film begins, which shifts the beat grid too.
- `voiceover`: `{src, at, volume}`. Music auto-ducks under the words in `transcript.json`.
- `captions`: `{enabled, size}`, voiceover subtitles.
- `sfx`: `{volume, onTransitions}`. Whips get a whoosh and flashes get an impact automatically.
- `grade`: `{match, exposure, contrast, saturation, warmth, tint, tints}`.
  - `match` 0.85 by default pulls each clip toward the house look. Use 1 for strict, 0.5 for a lighter touch.
- `texture`: `{grain, vignette, halation, softness}`, overriding the style.
- `opening.fromBlack` and `ending.toBlack`, in seconds.
- `titles`, `endCard: {text, sub, seconds}`

**Shot:** `{clip, in, beats | len, snap?, speed?, ramp?, move?, focus?, flip?, transition?, audio?, grade?, sfx?, note?}`
- `beats`: length in music beats. Use this whenever there's music.
- `len`: seconds. It snaps to the nearest beat when the style cuts on the beat; set `snap: false` to stop it.
- `speed`: 0.5 = half-speed. Footage shot at 50/60fps stays smooth down to 0.4–0.5; 24/25/30fps footage stutters below about 0.8.
- `ramp`: `[{at:0,speed:1},{at:0.4,speed:0.3},{at:1,speed:1.4}]`, where `at` is 0–1 across the shot. Ramps are eased.
- `move`: `{from:{scale,x,y,rot}, to:{…}, ease}`. x/y are in % of the frame.
  - push-in: `{from:{scale:1.08},to:{scale:1}}` reads as pull-back. Use `from 1 → to 1.08` for a push.
  - drift: `{from:{x:-2},to:{x:2,scale:1.04}}`
  - Keep `scale` ≥ 1.04 whenever x/y move, or the frame edge shows.
- `focus`: `{x,y}` 0–1, the crop anchor when 16:9 footage goes into 9:16/4:5 or under a letterbox.
- `transition` is how this shot **arrives**:

  | type | use |
  |---|---|
  | `cut` | default |
  | `dissolve` | time passing, softer sections (0.6s) |
  | `dip` | to black and back: chapter breaks (0.5s) |
  | `fade` | from black into this shot |
  | `flash` | white pop on a big accent, max 2–3 per film |
  | `whip` | fast directional blur-slide, needs `dir`, for energy and matching camera moves |
  | `blur` | dreamy defocus crossfade |

  `dur` overrides the default length. Overlapping types (`dissolve`, `blur`, `whip`) are centred on the cut, so they need a little spare footage either side of the shot's in and out.
- `audio`: natural sound volume 0–1. Use it for ambience such as waves, wind, a door or a laugh. Ramps and speed changes mute it.
- `sfx`: `whoosh` | `impact` | `riser` (ends on this cut) | `hit` | `tick`

**Title:** `{at, dur, text, sub?, style, n?, align?}`

| style | look |
|---|---|
| `center` | film title, wide-tracked |
| `location` | small caps, top left |
| `lower` | name/role with a rule, bottom left |
| `chapter` | "02" + title |
| `quote` | italic serif |
| `credit` | tiny line inside the letterbox bar |
| `big` | huge condensed word |

Fonts and tracking come from `style.type`. Titles fade and blur in and out. Give them 2–3.5s, and land `at` on a downbeat.

## Craft rules
- **Never cut mid-camera-move** unless the next shot continues the motion (a match cut or whip).
- **Vary framing every cut.** Wide → medium → detail, then back.
- **Hold the opener and the final shot longer** than anything else.
- **Leave space.** One bar of just music and image before the first title. One beat of black before the end card.
- **Natural sound** under the music (`audio: 0.3–0.6`) on 2–4 moments makes it feel shot rather than assembled.
- Watch for **colour jumps between neighbouring shots** in the render sheet. Even them out with per-shot `grade.exposure` / `grade.warmth`.

## Known gotchas
- **Beat tracking** is accurate to about 20ms on clear rhythmic music, but can lock onto double or half time on ambient tracks. Check the BPM in `beats.tsv` against the song, then set `music.start` so the film starts on a downbeat.
- **The render checker's shot detection misses dissolves and blurs,** so a low cut count there isn't necessarily wrong.
- **HDR footage** (iPhone default) needs ffmpeg with zscale (Homebrew ffmpeg has it), or it looks washed out.
- **Speed ramps** render as many tiny clips, so the studio preview can stutter. The render is fine.
- **Fonts** load from Google Fonts at render time, so you need internet access.
- **Media links:** `public/media`, `public/music` and `public/brand` are symlinks to `Working/`, `Music/` and `Brand/`. `new-edit.sh` creates them.
- After the user approves a render, commit `projects/<id>/` (not the media) and any template changes, then push.
