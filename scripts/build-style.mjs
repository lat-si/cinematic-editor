// Blend YOUR measured style with the inspiration refs into style/style.json (the house defaults
// every edit inherits). Your style is the base; style/blend.json says how much of each aspect to
// borrow from inspo (0 = all you, 1 = all inspo), and `overrides` pins exact values last.
// Usage: node scripts/build-style.mjs          (prints a mine-vs-inspo comparison too)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p, d = null) => (fs.existsSync(path.join(root, p)) ? JSON.parse(fs.readFileSync(path.join(root, p), "utf8")) : d);

const ASPECTS = ["format", "pacing", "look", "texture", "transitions", "audio"];
const blendPath = "style/blend.json";
const blend = read(blendPath) ?? {
  _help: "inspo: how much of each aspect to take from References/inspo (0 = all mine, 1 = all inspo; format is either/or at 0.5). overrides: exact values merged into style.json last (same shape). type/sound/notes: qualitative rules Claude reads from the contact sheets.",
  inspo: Object.fromEntries(ASPECTS.map((a) => [a, 0])),
  overrides: {},
  type: { titleFont: "Cormorant Garamond", titleWeight: 500, titleCase: "upper", titleTracking: 0.32, bodyFont: "Inter", subtitleFont: "Inter" },
  notes: [],
};
if (!fs.existsSync(path.join(root, blendPath))) fs.writeFileSync(path.join(root, blendPath), JSON.stringify(blend, null, 2) + "\n");

const mine = read("analysis/profile_mine.json");
const inspo = read("analysis/profile_inspo.json");
const has = (p) => p && p.refs > 0;

// Fallback look when a bucket is empty: restrained, filmic, slightly warm.
const BASE = {
  format: { aspect: "16:9", letterbox: 2.39, fps: 24 },
  pacing: { medianShot: 2.8, shortShot: 1.2, longShot: 5.5, firstShot: 4, acceleration: 1.3, beatSync: 0.6, accentSync: 0.5 },
  look: { blackPoint: 0.04, whitePoint: 0.93, midtone: 0.38, contrast: 0.62, saturation: 0.32, warmth: 0.05, shadowTint: [-0.012, 0.004, 0.014], highlightTint: [0.014, 0.004, -0.014] },
  texture: { grain: 0.35, vignette: 0.3, halation: 0.15, softness: 0 },
  transitions: { dipsPerMinute: 0.8, opensFromBlack: true, endsOnBlack: true },
  audio: { lufs: -14, musicDuckDb: -12 },
};

const v = (s) => (s && typeof s === "object" && "value" in s ? s.value : s);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const r3 = (x) => (x == null ? null : Math.round(x * 1000) / 1000);

/** Turn a measured profile into style values (null where a bucket has no data). */
function fromProfile(p) {
  if (!has(p)) return null;
  const vid = p.videos > 0;
  const aspectMap = { "2.76:1 (Ultra Panavision)": 2.76, "2.39:1 (scope)": 2.39, "2:1 (univisium)": 2, "1.85:1 (flat)": 1.85 };
  const lb = aspectMap[p.format.aspect] ?? null;
  const base = lb ? "16:9" : (p.format.aspect ?? null);
  const grain = v(p.texture.grain);
  const onBeat = v(p.audio.cutsOnBeat), chance = v(p.audio.cutsOnBeatByChance);
  return {
    format: vid ? { aspect: ["16:9", "9:16", "4:5", "1:1", "4:3"].includes(base) ? base : "16:9", letterbox: lb, fps: Number(p.format.fps) || null } : null,
    pacing: vid ? {
      medianShot: v(p.pacing.medianShot), shortShot: v(p.pacing.shortShot), longShot: v(p.pacing.longShot),
      firstShot: v(p.pacing.firstShot), acceleration: v(p.pacing.acceleration),
      // how strongly to pull cuts onto beats: excess over chance, scaled to 0–1
      beatSync: onBeat != null && chance != null ? r3(clamp((onBeat - chance) / Math.max(0.05, 1 - chance), 0, 1)) : null,
      accentSync: v(p.audio.cutsOnAccent),
    } : null,
    look: {
      blackPoint: v(p.color.blackPoint), whitePoint: v(p.color.whitePoint), midtone: v(p.color.midtone),
      contrast: v(p.color.contrast), saturation: v(p.color.saturation), warmth: v(p.color.warmth),
      shadowTint: p.color.shadowTint, highlightTint: p.color.highlightTint,
    },
    texture: {
      grain: grain == null ? null : r3(clamp((grain - 0.004) / 0.025, 0, 1)),
      vignette: v(p.texture.vignette) == null ? null : r3(clamp(v(p.texture.vignette) * 1.2, 0, 0.8)),
      halation: null, // can't be measured reliably; set in blend.json overrides
      softness: v(p.texture.sharpness) == null ? null : r3(clamp((0.09 - v(p.texture.sharpness)) / 0.07, 0, 1)),
    },
    transitions: vid ? {
      dipsPerMinute: v(p.transitions.dipsPerMinute),
      opensFromBlack: p.transitions.opensFromBlackShare == null ? null : p.transitions.opensFromBlackShare >= 0.5,
      endsOnBlack: p.transitions.endsOnBlackShare == null ? null : p.transitions.endsOnBlackShare >= 0.5,
    } : null,
    audio: v(p.audio.lufs) != null ? { lufs: r3(clamp(v(p.audio.lufs), -20, -12)) } : null,
  };
}

/** Mix two values: numbers/arrays interpolate, everything else switches at 0.5. */
function mix(a, b, t) {
  if (a == null) return b;
  if (b == null || t <= 0) return a;
  if (t >= 1) return b;
  if (typeof a === "number" && typeof b === "number") return r3(a + (b - a) * t);
  if (Array.isArray(a) && Array.isArray(b)) return a.map((x, i) => mix(x, b[i], t));
  if (typeof a === "object" && typeof b === "object") return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, mix(a[k], b[k], t)]));
  return t >= 0.5 ? b : a;
}
const merge = (a, b) => {
  if (b == null) return a;
  if (typeof a !== "object" || typeof b !== "object" || Array.isArray(b) || a == null) return b;
  return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, k in b ? merge(a[k], b[k]) : a[k]]));
};
const fill = (x, d) => merge(d, Object.fromEntries(Object.entries(x ?? {}).filter(([, val]) => val != null)));

const M = fromProfile(mine), I = fromProfile(inspo);
const style = { generatedAt: new Date().toISOString(), sources: { mine: mine?.refs ?? 0, inspo: inspo?.refs ?? 0 }, blend: blend.inspo };
for (const a of ASPECTS) {
  const m = fill(M?.[a], BASE[a]);
  const i = I?.[a] ? fill(I[a], m) : null;
  style[a] = mix(m, i, blend.inspo?.[a] ?? 0);
}
style.type = blend.type ?? {};
style.sound = blend.sound ?? {};
style.notes = blend.notes ?? [];
const final = merge(style, blend.overrides ?? {});
fs.mkdirSync(path.join(root, "style"), { recursive: true });
fs.writeFileSync(path.join(root, "style/style.json"), JSON.stringify(final, null, 2) + "\n");

// ---- comparison report ----------------------------------------------------
const rows = [];
const add = (aspect, key, label, fmt = (x) => x) => {
  const a = M?.[aspect]?.[key], b = I?.[aspect]?.[key], f = final[aspect]?.[key];
  const diff = typeof a === "number" && typeof b === "number" ? Math.abs(a - b) / (Math.abs(a) + Math.abs(b) + 1e-6) : a === b ? 0 : 1;
  rows.push({ aspect, label, mine: a == null ? "—" : fmt(a), inspo: b == null ? "—" : fmt(b), final: f == null ? "—" : fmt(f), diff: a == null || b == null ? -1 : diff });
};
const s = (x) => `${x}s`, p = (x) => `${Math.round(x * 100)}%`, n = (x) => `${x}`;
const tint = (x) => (Array.isArray(x) ? x.map((c) => (c >= 0 ? "+" : "") + Math.round(c * 1000)).join("/") : `${x}`);
add("format", "aspect", "frame", n); add("format", "letterbox", "letterbox", (x) => (x ? `${x}:1` : "none")); add("format", "fps", "fps", n);
add("pacing", "medianShot", "median shot", s); add("pacing", "shortShot", "short shots (p10)", s); add("pacing", "longShot", "long shots (p90)", s);
add("pacing", "acceleration", "speeds up toward end", (x) => `${x}×`); add("pacing", "beatSync", "cut-to-beat strength", p);
add("look", "contrast", "contrast", n); add("look", "blackPoint", "black point (lift)", n); add("look", "whitePoint", "white point (roll-off)", n);
add("look", "midtone", "midtone exposure", n); add("look", "saturation", "saturation", n); add("look", "warmth", "warmth (R−B)", n);
add("look", "shadowTint", "shadow tint r/g/b", tint); add("look", "highlightTint", "highlight tint r/g/b", tint);
add("texture", "grain", "grain", n); add("texture", "vignette", "vignette", n); add("texture", "softness", "softness", n);
add("transitions", "dipsPerMinute", "dips to black /min", n); add("audio", "lufs", "loudness", (x) => `${x} LUFS`);

const pad = (x, w) => String(x).padEnd(w);
console.log(`\nstyle/style.json  (mine: ${style.sources.mine} refs, inspo: ${style.sources.inspo} refs)`);
console.log(pad("aspect", 13) + pad("measure", 24) + pad("mine", 16) + pad("inspo", 16) + "→ final");
for (const r of rows) console.log(pad(r.aspect, 13) + pad(r.label, 24) + pad(r.mine, 16) + pad(r.inspo, 16) + "→ " + r.final);
if (M && I) {
  const big = rows.filter((r) => r.diff > 0.25).sort((a, b) => b.diff - a.diff).slice(0, 6);
  if (big.length) console.log("\nBiggest differences (what inspo would change): " + big.map((r) => `${r.label} (${r.mine} → ${r.inspo})`).join("; "));
}
console.log(`Borrowing from inspo: ${Object.entries(blend.inspo ?? {}).filter(([, x]) => x > 0).map(([k, x]) => `${k} ${Math.round(x * 100)}%`).join(", ") || "nothing yet (edit style/blend.json)"}`);
