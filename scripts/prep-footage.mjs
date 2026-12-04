// Prepare footage for a new cinematic edit. Reads originals only; writes to Working/ and projects/<id>/.
// Usage: node scripts/prep-footage.mjs <id> <clip-or-folder>... [--music Music/track.wav] [--vo path/to/voice.wav]
//        [--prompt "names, jargon"] [--length 45] [--4k]
// Writes projects/<id>/: clips.json, clips.tsv (human summary), beats.json + beats.tsv (if music),
//        transcript.json (if voiceover), meta.json, edit.json (first assembly; never overwritten).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { VIDEO_EXT, contactSheet, ffprobe, mean, pcm, round, sampleFrames, sceneCuts } from "./lib/media.mjs";
import { colorStats, textureStats } from "./lib/color.mjs";
import { analyzeMusic } from "./lib/beats.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const opt = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null);
const flags = new Set(["--music", "--vo", "--prompt", "--length"]);
const positional = argv.filter((a, i) => !a.startsWith("--") && !flags.has(argv[i - 1]));
const [id, ...inputs] = positional;
if (!id || !inputs.length) {
  console.error("usage: node scripts/prep-footage.mjs <id> <clip-or-folder>... [--music file] [--vo file] [--prompt text] [--length s] [--4k]");
  process.exit(1);
}
const fourK = argv.includes("--4k");
const style = JSON.parse(fs.readFileSync(path.join(root, "style/style.json"), "utf8"));
const proj = path.join(root, "projects", id);
const work = path.join(root, "Working", id);
const sheets = path.join(root, "analysis", id);
for (const d of [proj, work, sheets]) fs.mkdirSync(d, { recursive: true });

const sh = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`${cmd} failed: ${r.stderr?.slice(-800)}`);
  return r.stdout;
};
const hasFilter = (name) => spawnSync("ffmpeg", ["-hide_banner", "-filters"], { encoding: "utf8" }).stdout.includes(` ${name} `);

// ---- 1. collect clips --------------------------------------------------------
const files = inputs.flatMap((p) => {
  const abs = path.resolve(p);
  if (!fs.existsSync(abs)) { console.warn(`missing: ${p}`); return []; }
  return fs.statSync(abs).isDirectory() ? fs.readdirSync(abs).filter((f) => VIDEO_EXT.test(f) && !f.startsWith(".")).sort().map((f) => path.join(abs, f)) : [abs];
});
if (!files.length) { console.error("No video files found."); process.exit(1); }
console.log(`${files.length} clip(s) -> Working/${id}/`);

const outShort = fourK ? 2160 : 1080;
const clips = [];
for (const src of files) {
  const name = path.basename(src).replace(/\.[^.]+$/, "");
  const cid = name.replace(/[^A-Za-z0-9_-]/g, "_");
  const out = path.join(work, `${cid}.mp4`);
  const probe = ffprobe(src);
  if (!fs.existsSync(out)) {
    const short = Math.min(probe.width, probe.height);
    const vf = [];
    const hdr = /b67|2084/.test(probe.colorTransfer ?? "");
    if (hdr) {
      if (hasFilter("zscale") && hasFilter("tonemap")) vf.push("zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv");
      else console.warn(`  ! ${name} is HDR (${probe.colorTransfer}) and this ffmpeg has no zscale/tonemap: colours will look flat/washed. Install ffmpeg with zimg (Homebrew's ffmpeg has it).`);
    }
    if (short > outShort) vf.push(`scale='if(lt(iw,ih),${outShort},-2)':'if(lt(iw,ih),-2,${outShort})':flags=lanczos+accurate_rnd+full_chroma_int`);
    vf.push("format=yuv420p");
    console.log(`  copy  ${path.basename(src)} (${probe.width}x${probe.height} ${probe.fps}fps${hdr ? " HDR" : ""})`);
    sh("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-n", "-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-vf", vf.join(","),
      "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-profile:v", "high", "-g", "12", // short GOP = fast seeking in Remotion
      "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", out]);
  }
  const p = ffprobe(out);
  // per-0.25s samples: motion (shake/action), sharpness (focus), exposure
  const step = 0.25;
  const s = sampleFrames(out, { every: step, w: 128, maxFrames: Math.ceil(p.duration / step) + 2 });
  const cuts = sceneCuts(out);
  const perSec = [];
  for (let k = 0; k < s.frames.length; k++) {
    const f = s.frames[k], g = s.frames[k - 1];
    let d = 0, L = 0;
    for (let i = 0; i < f.length; i += 3) { L += f[i] + f[i + 1] + f[i + 2]; if (g) d += Math.abs(f[i] - g[i]) + Math.abs(f[i + 1] - g[i + 1]); }
    const tx = textureStats({ w: s.w, h: s.h, frames: [f] });
    perSec.push({ t: k * step, motion: g ? d / (f.length / 3) / 2 / 255 : 0, sharp: tx.sharpness, luma: L / f.length / 255 });
  }
  // best windows: steady-ish (low motion *variance*), sharp, not black/blown, not across an internal cut
  const winLen = Math.max(1.5, Math.min(4, style.pacing.medianShot * 1.4));
  const n = Math.max(1, Math.round(winLen / step));
  const cand = [];
  for (let a = 0; a + n <= perSec.length; a += 2) {
    const w = perSec.slice(a, a + n);
    const t0 = w[0].t, t1 = w.at(-1).t + step;
    if (cuts.some((c) => c > t0 + 0.1 && c < t1 - 0.1)) continue;
    const m = w.map((x) => x.motion), ms = mean(m), jitter = Math.sqrt(mean(m.map((x) => (x - ms) ** 2)));
    const sharp = mean(w.map((x) => x.sharp)), luma = mean(w.map((x) => x.luma));
    const exposureOk = luma > 0.06 && luma < 0.92 ? 1 : 0.3;
    const score = (sharp * 10) * exposureOk / (1 + jitter * 40) * (1 - Math.min(0.5, Math.abs(ms - 0.02) * 6)); // a little movement reads cinematic; shaky jitter doesn't
    cand.push({ in: round(t0, 2), out: round(Math.min(t1, p.duration), 2), score: round(score, 3), motion: round(ms, 3), jitter: round(jitter, 3) });
  }
  const best = [];
  for (const c of cand.sort((x, y) => y.score - x.score)) {
    if (best.every((b) => c.out <= b.in || c.in >= b.out)) best.push(c);
    if (best.length >= 4) break;
  }
  const look = colorStats(sampleFrames(out, { every: Math.max(0.5, p.duration / 40), w: 160 }));
  contactSheet(out, path.join(sheets, `${cid}_sheet.jpg`), { cols: 6, rows: 3, w: 300, duration: p.duration });
  clips.push({
    id: cid, src: `media/${id}/${cid}.mp4`, original: path.relative(root, src),
    duration: round(p.duration, 3), fps: p.fps, width: p.width, height: p.height, hasAudio: p.hasAudio,
    look: { blackPoint: look.blackPoint, whitePoint: look.whitePoint, midtone: look.midtone, contrast: look.contrast, saturation: look.saturation, warmth: look.warmth, shadowTint: look.shadowTint.rgb, highlightTint: look.highlightTint.rgb },
    internalCuts: cuts.map((c) => round(c, 2)),
    best: best.sort((a, b) => a.in - b.in),
    motion: round(mean(perSec.map((x) => x.motion)), 3),
  });
  console.log(`  look  ${cid}: ${round(p.duration, 1)}s, ${best.length} usable window(s), motion ${round(mean(perSec.map((x) => x.motion)), 3)}`);
}
fs.writeFileSync(path.join(proj, "clips.json"), JSON.stringify({ clips }, null, 2) + "\n");
fs.writeFileSync(path.join(proj, "clips.tsv"),
  "clip\tdur\tfps\tsize\tmotion\tbest windows (in–out score)\tinternal cuts\n" +
  clips.map((c) => [c.id, c.duration, c.fps, `${c.width}x${c.height}`, c.motion, c.best.map((b) => `${b.in}–${b.out} (${b.score})`).join(", "), c.internalCuts.join(" ")].join("\t")).join("\n") + "\n");

// ---- 2. music ------------------------------------------------------------------
let beats = {};
const musicArg = opt("--music");
let musicSrc = null;
if (musicArg) {
  const abs = path.resolve(musicArg);
  const musicDir = path.join(root, "Music");
  fs.mkdirSync(musicDir, { recursive: true });
  const dest = abs.startsWith(musicDir) ? abs : path.join(musicDir, path.basename(abs));
  if (dest !== abs && !fs.existsSync(dest)) fs.copyFileSync(abs, dest); // copy, never move
  musicSrc = `music/${path.relative(musicDir, dest)}`;
  const m = analyzeMusic(pcm(dest));
  beats = { src: musicSrc, duration: round(ffprobe(dest).duration, 2), ...m };
  fs.writeFileSync(path.join(proj, "beats.tsv"),
    `bpm\t${m.bpm}\nbeat length\t${round(60 / m.bpm, 3)}s\n\nsections (s)\n${m.sections.map((s) => `${s.from}-${s.to}\t${s.energy}`).join("\n")}\n\naccents (hits worth cutting on)\n${m.accents.map((a) => `${a.t}\t${a.strength}`).join("\n")}\n\ndownbeats\n${m.downbeats.join(" ")}\n`);
  console.log(`music: ${path.basename(dest)} ${m.bpm} BPM, ${m.beats.length} beats, ${m.accents.length} accents`);
}
fs.writeFileSync(path.join(proj, "beats.json"), JSON.stringify(beats, null, 2) + "\n");

// ---- 3. voiceover (optional) ---------------------------------------------------
const voArg = opt("--vo");
let voSrc = null;
if (voArg) {
  const base = path.basename(voArg).replace(/\.[^.]+$/, "");
  sh("bash", [path.join(root, "scripts/clean-audio.sh"), path.resolve(voArg)]);
  voSrc = `media/audio/${base}_clean.wav`;
  const model = path.join(root, "models/ggml-large-v3-turbo-q5_0.bin");
  if (fs.existsSync(model) && spawnSync("which", ["whisper-cli"]).status === 0) {
    sh("bash", [path.join(root, "scripts/transcribe-local.sh"), path.join(root, "Working/audio", `${base}_clean.wav`), path.join(proj, "transcript.json"), "en", opt("--prompt") ?? ""]);
    const t = JSON.parse(fs.readFileSync(path.join(proj, "transcript.json"), "utf8"));
    fs.writeFileSync(path.join(proj, "words.tsv"), t.words.map((w, i) => `${i}\t${w.start.toFixed(2)}\t${w.end.toFixed(2)}\t${w.text}`).join("\n") + "\n");
  } else console.warn("  ! voiceover cleaned but not transcribed (needs whisper-cli + models/ggml-large-v3-turbo-q5_0.bin). Subtitles/ducking need transcript.json.");
}

// ---- 4. meta + first assembly ----------------------------------------------------
fs.writeFileSync(path.join(proj, "meta.json"), JSON.stringify({ created: new Date().toISOString(), footage: files.map((f) => path.relative(root, f)), music: musicArg, voiceover: voArg }, null, 2) + "\n");
const editPath = path.join(proj, "edit.json");
if (!fs.existsSync(editPath)) {
  const period = beats.bpm ? 60 / beats.bpm : null;
  const target = Number(opt("--length")) || (beats.duration ? Math.min(beats.duration, 90) : Math.min(60, clips.reduce((a, c) => a + c.duration, 0)));
  const shots = [];
  let t = 0, k = 0;
  const pool = clips.map((c) => [...c.best]);
  while (t < target - 0.5 && pool.some((p) => p.length)) {
    const ci = k % clips.length; k++;
    const win = pool[ci].shift();
    if (!win) continue;
    const want = shots.length === 0 ? style.pacing.firstShot : style.pacing.medianShot;
    const shot = { clip: clips[ci].id, in: win.in };
    if (period) shot.beats = Math.max(1, Math.round(want / period / 2) * 2 || 1);
    else shot.len = round(want, 2);
    if (shots.length === 0) shot.move = { from: { scale: 1.0 }, to: { scale: 1.06 } };
    shots.push(shot);
    t += period ? shot.beats * period : shot.len;
  }
  const edit = {
    title: id,
    format: style.format.aspect,
    letterbox: style.format.letterbox,
    fps: style.format.fps,
    music: musicSrc ? { src: musicSrc, start: 0, volume: 0.9, fadeIn: 0.3, fadeOut: 2.5 } : null,
    voiceover: voSrc ? { src: voSrc, at: 1, volume: 1 } : null,
    captions: { enabled: !!voSrc, size: 34 },
    sfx: { volume: 0.4, onTransitions: true },
    grade: { match: 0.85 },
    texture: {},
    opening: { fromBlack: style.transitions.opensFromBlack ? 0.8 : 0 },
    ending: { toBlack: style.transitions.endsOnBlack ? 1.2 : 0 },
    shots,
    titles: [{ at: 1.0, dur: 3.2, text: id.replace(/[-_]/g, " "), style: "center" }],
    endCard: null,
  };
  fs.writeFileSync(editPath, JSON.stringify(edit, null, 2) + "\n");
  console.log(`edit.json: first assembly with ${shots.length} shots (~${round(t, 1)}s). Rewrite it — this is just a starting cut.`);
}
spawnSync("node", [path.join(root, "scripts/register-projects.mjs")], { stdio: "inherit" });
console.log(`\ndone: projects/${id}/  (read clips.tsv${musicArg ? ", beats.tsv" : ""} and the contact sheets in analysis/${id}/ before writing edit.json)`);
