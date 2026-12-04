// Measure every reference in References/mine (YOUR style) and References/inspo (things to borrow).
// Usage: node scripts/analyze-refs.mjs [--force] [--only mine|inspo]
// Writes per ref:   analysis/refs/<bucket>/<name>.json + <name>_sheet.jpg
// Writes per bucket: analysis/profile_<bucket>.json   (duration-weighted summary)
// Then runs build-style.mjs so style/style.json reflects the new profiles.
// References are only READ. Videos, stills and music tracks are all accepted.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { AUDIO_EXT, IMAGE_EXT, VIDEO_EXT, activePicture, blackSegments, contactSheet, ffprobe, loudness, mean, median, pcm, pct, round, sampleFrames, sceneCuts } from "./lib/media.mjs";
import { colorStats, motionEnergy, textureStats } from "./lib/color.mjs";
import { analyzeMusic, cutsOnBeat } from "./lib/beats.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const force = args.includes("--force");
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
const BUCKETS = ["mine", "inspo"].filter((b) => !only || b === only);

const ratioName = (r) => {
  const known = [[2.76, "2.76:1 (Ultra Panavision)"], [2.39, "2.39:1 (scope)"], [2.0, "2:1 (univisium)"], [1.85, "1.85:1 (flat)"],
    [16 / 9, "16:9"], [4 / 3, "4:3"], [1, "1:1"], [4 / 5, "4:5"], [9 / 16, "9:16"]];
  return known.reduce((a, b) => (Math.abs(b[0] - r) < Math.abs(a[0] - r) ? b : a))[1];
};

function analyzeVideo(file, outDir, name) {
  const probe = ffprobe(file);
  const pic = activePicture(file, probe);
  const cuts = sceneCuts(file);
  const shots = [0, ...cuts, probe.duration].slice(1).map((t, i, a) => t - (i ? a[i - 1] : 0)).filter((d) => d > 0.04);
  const shotStarts = [0, ...cuts];
  const third = probe.duration / 3;
  const shotsIn = (a, b) => shots.filter((_, i) => shotStarts[i] >= a && shotStarts[i] < b);
  const blacks = blackSegments(file);
  const dips = blacks.filter((b) => b.from > 0.3 && b.to < probe.duration - 0.3);

  const every = Math.max(0.25, Math.min(1, probe.duration / 240));
  const sample = sampleFrames(file, { every, w: 160, crop: pic.crop });
  const cutIdx = new Set(cuts.map((c) => Math.ceil(c / every)));
  const color = colorStats(sample);
  const texture = textureStats(sample);
  const motion = motionEnergy(sample, cutIdx);

  let audio = null;
  if (probe.hasAudio) {
    const x = pcm(file);
    const music = analyzeMusic(x);
    const loud = loudness(file);
    const chance = music ? round(Math.min(1, (2 * 0.09 * music.bpm) / 60), 2) : null;
    audio = {
      ...loud,
      bpm: music?.bpm ?? null,
      cutsOnBeat: music ? cutsOnBeat(cuts, music.beats) : null,
      cutsOnBeatByChance: chance, // compare against this: e.g. 0.8 vs 0.3 chance = clearly cut to the beat
      cutsOnAccent: music ? cutsOnBeat(cuts, music.accents.map((a) => a.t), 0.12) : null,
      energySections: music?.sections ?? [],
    };
  }

  contactSheet(file, path.join(outDir, `${name}_sheet.jpg`), { duration: probe.duration });
  return {
    kind: "video",
    file: path.relative(root, file),
    duration: round(probe.duration, 2),
    container: { width: probe.width, height: probe.height, fps: probe.fps, hdr: /b67|2084/.test(probe.colorTransfer ?? "") },
    format: {
      activeWidth: pic.width, activeHeight: pic.height,
      aspect: round(pic.width / pic.height, 3),
      aspectName: ratioName(pic.width / pic.height),
      letterboxed: !!pic.crop,
    },
    pacing: {
      shots: shots.length,
      cutsPerMinute: round((cuts.length / probe.duration) * 60, 1),
      medianShot: round(median(shots), 2),
      meanShot: round(mean(shots), 2),
      shortShot: round(pct(shots, 10), 2), // p10
      longShot: round(pct(shots, 90), 2), // p90
      firstShot: round(shots[0], 2),
      acceleration: round((median(shotsIn(0, third)) ?? 0) / (median(shotsIn(2 * third, 1e9)) || 1), 2), // >1 = cuts get faster toward the end
      cutTimes: cuts.map((c) => round(c, 2)),
    },
    transitions: {
      dipsToBlack: dips.length,
      dipsPerMinute: round((dips.length / probe.duration) * 60, 2),
      opensFromBlack: blacks.some((b) => b.from <= 0.3),
      endsOnBlack: blacks.some((b) => b.to >= probe.duration - 0.3),
    },
    color, texture, motion, audio,
  };
}

function analyzeStill(file, outDir, name) {
  const sample = sampleFrames(file, { w: 240 });
  const probe = ffprobe(file);
  fs.copyFileSync(file, path.join(outDir, `${name}_still${path.extname(file).toLowerCase()}`));
  return {
    kind: "still", file: path.relative(root, file),
    format: { aspect: round(probe.width / probe.height, 3), aspectName: ratioName(probe.width / probe.height) },
    color: colorStats(sample), texture: textureStats(sample),
  };
}

function analyzeTrack(file) {
  const probe = ffprobe(file);
  const music = analyzeMusic(pcm(file));
  return { kind: "music", file: path.relative(root, file), duration: round(probe.duration, 2), ...loudness(file), ...music, beats: undefined, downbeats: undefined, beatCount: music?.beats.length };
}

/** Duration-weighted summary of one bucket. Stills count as 3s of footage for colour/texture. */
function profile(items) {
  const vids = items.filter((i) => i.kind === "video");
  const looks = items.filter((i) => i.color);
  const wOf = (i) => (i.kind === "video" ? i.duration : 3);
  const wavg = (list, get) => {
    const v = list.map((i) => [get(i), wOf(i)]).filter(([x]) => x != null && !Number.isNaN(x));
    const W = v.reduce((a, [, w]) => a + w, 0);
    return W ? round(v.reduce((a, [x, w]) => a + x * w, 0) / W, 4) : null;
  };
  const range = (list, get) => {
    const v = list.map(get).filter((x) => x != null);
    return v.length ? [round(Math.min(...v), 3), round(Math.max(...v), 3)] : null;
  };
  const stat = (list, get) => ({ value: wavg(list, get), range: range(list, get) });
  const aspects = vids.map((v) => v.format.aspectName);
  const mode = (a) => (a.length ? Object.entries(a.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {})).sort((x, y) => y[1] - x[1])[0][0] : null);
  const tints = (k) => [0, 1, 2].map((c) => wavg(looks, (i) => i.color[k].rgb[c]));
  const audioVids = vids.filter((v) => v.audio);
  const fpsList = vids.map((v) => Math.round(v.container.fps));

  return {
    refs: items.length, videos: vids.length, stills: items.filter((i) => i.kind === "still").length, tracks: items.filter((i) => i.kind === "music").length,
    totalSeconds: round(vids.reduce((a, v) => a + v.duration, 0), 1),
    format: {
      aspect: mode(aspects), letterboxedShare: vids.length ? round(vids.filter((v) => v.format.letterboxed).length / vids.length, 2) : null,
      aspectValue: wavg(vids, (v) => v.format.aspect), fps: mode(fpsList.map(String)),
    },
    pacing: {
      medianShot: stat(vids, (v) => v.pacing.medianShot),
      cutsPerMinute: stat(vids, (v) => v.pacing.cutsPerMinute),
      shortShot: stat(vids, (v) => v.pacing.shortShot),
      longShot: stat(vids, (v) => v.pacing.longShot),
      firstShot: stat(vids, (v) => v.pacing.firstShot),
      acceleration: stat(vids, (v) => v.pacing.acceleration),
    },
    transitions: {
      dipsPerMinute: stat(vids, (v) => v.transitions.dipsPerMinute),
      opensFromBlackShare: vids.length ? round(vids.filter((v) => v.transitions.opensFromBlack).length / vids.length, 2) : null,
      endsOnBlackShare: vids.length ? round(vids.filter((v) => v.transitions.endsOnBlack).length / vids.length, 2) : null,
    },
    color: {
      brightness: stat(looks, (i) => i.color.brightness),
      midtone: stat(looks, (i) => i.color.midtone),
      blackPoint: stat(looks, (i) => i.color.blackPoint),
      whitePoint: stat(looks, (i) => i.color.whitePoint),
      contrast: stat(looks, (i) => i.color.contrast),
      saturation: stat(looks, (i) => i.color.saturation),
      warmth: stat(looks, (i) => i.color.warmth),
      tealOrange: stat(looks, (i) => i.color.tealOrange),
      shadowTint: tints("shadowTint"),
      highlightTint: tints("highlightTint"),
      palettes: looks.map((i) => ({ ref: path.basename(i.file), palette: i.color.palette })),
    },
    texture: {
      grain: stat(looks, (i) => i.texture.grain),
      sharpness: stat(looks, (i) => i.texture.sharpness),
      vignette: stat(looks, (i) => i.texture.vignette),
    },
    motion: { motion: stat(vids, (v) => v.motion.motion) },
    audio: {
      lufs: stat(audioVids, (v) => v.audio.lufs),
      bpm: stat(audioVids, (v) => v.audio.bpm),
      cutsOnBeat: stat(audioVids, (v) => v.audio.cutsOnBeat),
      cutsOnBeatByChance: stat(audioVids, (v) => v.audio.cutsOnBeatByChance),
      cutsOnAccent: stat(audioVids, (v) => v.audio.cutsOnAccent),
      tracks: items.filter((i) => i.kind === "music").map((t) => ({ ref: path.basename(t.file), bpm: t.bpm, lufs: t.lufs })),
    },
  };
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.name.startsWith(".") ? [] : e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}

for (const bucket of BUCKETS) {
  const src = path.join(root, "References", bucket);
  const outDir = path.join(root, "analysis", "refs", bucket);
  fs.mkdirSync(outDir, { recursive: true });
  const files = walk(src).filter((f) => VIDEO_EXT.test(f) || IMAGE_EXT.test(f) || AUDIO_EXT.test(f));
  console.log(`\n${bucket}: ${files.length} reference file(s) in References/${bucket}/`);
  const items = [];
  for (const file of files) {
    const name = path.relative(src, file).replace(/[\\/]/g, "__").replace(/\.[^.]+$/, "");
    const out = path.join(outDir, `${name}.json`);
    if (!force && fs.existsSync(out) && fs.statSync(out).mtimeMs > fs.statSync(file).mtimeMs) {
      items.push(JSON.parse(fs.readFileSync(out, "utf8")));
      console.log(`  cached  ${path.basename(file)}`);
      continue;
    }
    const t0 = Date.now();
    try {
      const r = VIDEO_EXT.test(file) ? analyzeVideo(file, outDir, name) : IMAGE_EXT.test(file) ? analyzeStill(file, outDir, name) : analyzeTrack(file);
      fs.writeFileSync(out, JSON.stringify(r, null, 2));
      items.push(r);
      const summary = r.kind === "video"
        ? `${r.duration}s ${r.format.aspectName}, ${r.pacing.shots} shots (median ${r.pacing.medianShot}s)` + (r.audio?.bpm ? `, ${r.audio.bpm} BPM, ${Math.round((r.audio.cutsOnBeat ?? 0) * 100)}% cuts on beat` : "")
        : r.kind === "music" ? `${r.bpm} BPM, ${r.lufs} LUFS` : `${r.format.aspectName} still`;
      console.log(`  done    ${path.basename(file)}: ${summary} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    } catch (e) {
      console.warn(`  FAILED  ${path.basename(file)}: ${e.message.split("\n")[0]}`);
    }
  }
  // drop analyses whose reference was removed
  const keep = new Set(files.map((f) => path.relative(src, f).replace(/[\\/]/g, "__").replace(/\.[^.]+$/, "")));
  for (const f of fs.readdirSync(outDir)) {
    const base = f.replace(/(_sheet\.jpg|_still\.[a-z]+|\.json)$/, "");
    if (!keep.has(base)) fs.rmSync(path.join(outDir, f));
  }
  fs.writeFileSync(path.join(root, "analysis", `profile_${bucket}.json`), JSON.stringify(profile(items), null, 2));
  console.log(`  -> analysis/profile_${bucket}.json`);
}

const r = spawnSync("node", [path.join(root, "scripts/build-style.mjs")], { stdio: "inherit" });
process.exit(r.status ?? 0);
