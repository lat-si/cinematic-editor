// Verify a render against the house style: contact sheet, pacing, cut-to-beat, grade, loudness.
// Usage: node scripts/check-render.mjs <id> [file]   (file defaults to done/<id>_<format>.mp4)
// Writes analysis/<id>/render_sheet.jpg and analysis/<id>/render_check.json, prints a table.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { activePicture, contactSheet, ffprobe, loudness, median, round, sampleFrames, sceneCuts } from "./lib/media.mjs";
import { colorStats, textureStats } from "./lib/color.mjs";
import { cutsOnBeat } from "./lib/beats.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const id = process.argv[2];
if (!id) { console.error("usage: node scripts/check-render.mjs <id> [file]"); process.exit(1); }
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
const style = read("style/style.json");
const edit = read(`projects/${id}/edit.json`);
const beats = fs.existsSync(path.join(root, `projects/${id}/beats.json`)) ? read(`projects/${id}/beats.json`) : {};
const fmt = (edit.format ?? style.format.aspect).replace(":", "x");
const file = process.argv[3] ?? path.join(root, "done", `${id}_${fmt}.mp4`);
if (!fs.existsSync(file)) { console.error(`no render at ${file}`); process.exit(1); }

const probe = ffprobe(file);
const outDir = path.join(root, "analysis", id);
fs.mkdirSync(outDir, { recursive: true });
contactSheet(file, path.join(outDir, "render_sheet.jpg"), { cols: 6, rows: 5, w: 300, duration: probe.duration });

const pic = activePicture(file, probe);
const cuts = sceneCuts(file);
const shots = [0, ...cuts, probe.duration].slice(1).map((t, i, a) => t - (i ? a[i - 1] : 0)).filter((d) => d > 0.04);
const sample = sampleFrames(file, { every: 0.5, w: 160, crop: pic.crop });
// compare picture frames only: fades, dips and the end card would drag every average down
const lit = { ...sample, frames: sample.frames.filter((f) => { let s = 0; for (let i = 0; i < f.length; i += 3) s += f[i] + f[i + 1] + f[i + 2]; return s / f.length / 255 > 0.08; }) };
const c = colorStats(lit.frames.length ? lit : sample), tx = textureStats(lit.frames.length ? lit : sample);
const loud = loudness(file);
const off = edit.music?.start ?? 0;
const B = (beats.beats ?? []).map((b) => b - off);

const rows = [
  ["frame", `${probe.width}x${probe.height} @${probe.fps}`, `${style.format.aspect} @${style.format.fps}`],
  ["picture aspect", round(pic.width / pic.height, 2), edit.letterbox ?? style.format.letterbox ?? "open"],
  ["median shot", `${round(median(shots), 2)}s`, `${style.pacing.medianShot}s`],
  ["shots", shots.length, "—"],
  ["cuts on beat", B.length ? `${Math.round(cutsOnBeat(cuts, B) * 100)}%` : "no music", style.pacing.beatSync >= 0.4 ? "high" : "loose"],
  ["black point", c.blackPoint, style.look.blackPoint],
  ["white point", c.whitePoint, style.look.whitePoint],
  ["midtone", c.midtone, style.look.midtone],
  ["saturation", c.saturation, style.look.saturation],
  ["warmth", c.warmth, style.look.warmth],
  ["vignette", tx.vignette, style.texture.vignette],
  ["loudness", `${loud.lufs} LUFS / ${loud.truePeak} dBTP`, `${style.audio.lufs} LUFS`],
];
const pad = (x, w) => String(x).padEnd(w);
console.log(`\n${path.relative(root, file)}  (${round(probe.duration, 1)}s)`);
console.log(pad("check", 16) + pad("render", 28) + "target");
for (const r of rows) console.log(pad(r[0], 16) + pad(r[1], 28) + r[2]);
const warn = [];
if (Math.abs(c.midtone - style.look.midtone) > 0.08) warn.push("exposure is off the house look (midtone) — adjust grade.exposure or grade.match");
if (Math.abs(c.saturation - style.look.saturation) > 0.1) warn.push("saturation is off the house look");
if (loud.lufs != null && Math.abs(loud.lufs - style.audio.lufs) > 1.5) warn.push("loudness is more than 1.5 LU off target");
if (loud.truePeak != null && loud.truePeak > -0.5) warn.push("true peak above -0.5 dBTP (risk of clipping after upload)");
if (warn.length) console.log("\n! " + warn.join("\n! "));
console.log(`\ncontact sheet: analysis/${id}/render_sheet.jpg  — look at it before showing the user.`);
fs.writeFileSync(path.join(outDir, "render_check.json"), JSON.stringify({ file: path.relative(root, file), duration: probe.duration, cuts, color: c, texture: tx, loudness: loud, warnings: warn }, null, 2));
