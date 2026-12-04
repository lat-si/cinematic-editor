// Colour & texture measurements from small RGB frames. Pure JS, no dependencies.
import { mean, pct, round } from "./media.mjs";

const lumaOf = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function rgbToHsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, mx ? d / mx : 0, mx];
}
export const hex = ([r, g, b]) => "#" + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("");

/**
 * Per-frame tonal + colour stats, aggregated over the clip.
 * All values are 0–1 unless stated.
 *  - blackPoint / whitePoint: 1st / 99th luma percentile (lifted blacks, rolled-off highlights)
 *  - contrast: p95 − p5 luma spread
 *  - saturation: mean HSV saturation of non-near-black pixels
 *  - warmth: mean (R − B) in the midtones (+ = warm/orange, − = cool/teal)
 *  - shadowTint / highlightTint: average colour offset from neutral in shadows / highlights
 *  - tealOrange: how strongly shadows go teal while skin/highlights go orange
 */
export function colorStats({ w, h, frames }) {
  const per = [];
  const allTintS = [0, 0, 0], allTintH = [0, 0, 0];
  let nS = 0, nH = 0;
  const hueHist = new Float64Array(12);
  const palettePixels = [];
  for (const f of frames) {
    const L = [];
    let satSum = 0, satN = 0, warmSum = 0, warmN = 0;
    for (let i = 0; i < f.length; i += 3) {
      const r = f[i] / 255, g = f[i + 1] / 255, b = f[i + 2] / 255;
      const y = lumaOf(r, g, b);
      L.push(y);
      const [hh, s, v] = rgbToHsv(r, g, b);
      if (v > 0.08) { satSum += s; satN++; if (s > 0.12) hueHist[Math.floor(hh / 30) % 12] += s; }
      if (y > 0.25 && y < 0.75) { warmSum += r - b; warmN++; }
      const m = (r + g + b) / 3;
      if (y < 0.22 && y > 0.02) { allTintS[0] += r - m; allTintS[1] += g - m; allTintS[2] += b - m; nS++; }
      if (y > 0.7 && y < 0.98) { allTintH[0] += r - m; allTintH[1] += g - m; allTintH[2] += b - m; nH++; }
      if ((i / 3) % 7 === 0) palettePixels.push([r, g, b]);
    }
    per.push({
      luma: mean(L),
      p1: pct(L, 1), p5: pct(L, 5), p50: pct(L, 50), p95: pct(L, 95), p99: pct(L, 99),
      sat: satN ? satSum / satN : 0,
      warm: warmN ? warmSum / warmN : 0,
    });
  }
  const agg = (k) => mean(per.map((p) => p[k]));
  const tintS = allTintS.map((v) => (nS ? v / nS : 0));
  const tintH = allTintH.map((v) => (nH ? v / nH : 0));
  // teal shadows = blue+green above red; orange highlights = red above blue
  const tealOrange = Math.max(0, ((tintS[1] + tintS[2]) / 2 - tintS[0]) + (tintH[0] - tintH[2]));
  const hues = [...hueHist].map((v, i) => ({ hue: i * 30 + 15, weight: v }));
  const tot = hues.reduce((a, b) => a + b.weight, 0) || 1;
  return {
    brightness: round(agg("luma")),
    midtone: round(agg("p50")),
    blackPoint: round(agg("p1")),
    whitePoint: round(agg("p99")),
    contrast: round(agg("p95") - agg("p5")),
    saturation: round(agg("sat")),
    warmth: round(agg("warm")),
    shadowTint: { rgb: tintS.map((v) => round(v, 4)), hex: hex(tintS.map((v) => 0.5 + v * 4)) },
    highlightTint: { rgb: tintH.map((v) => round(v, 4)), hex: hex(tintH.map((v) => 0.5 + v * 4)) },
    tealOrange: round(tealOrange, 4),
    dominantHues: hues.sort((a, b) => b.weight - a.weight).slice(0, 3).map((x) => ({ hue: x.hue, share: round(x.weight / tot, 2) })),
    palette: kmeansPalette(palettePixels, 6),
    variance: round(Math.sqrt(mean(per.map((p) => (p.luma - agg("luma")) ** 2)))), // how much exposure changes shot to shot
  };
}

/** Tiny k-means for a 6-swatch palette, sorted dark → light. */
function kmeansPalette(px, k) {
  if (px.length < k) return [];
  const step = Math.max(1, Math.floor(px.length / 4000));
  const pts = px.filter((_, i) => i % step === 0);
  let c = Array.from({ length: k }, (_, i) => pts[Math.floor(((i + 0.5) * pts.length) / k)].slice());
  // seed better: sort by luma first
  pts.sort((a, b) => lumaOf(...a) - lumaOf(...b));
  c = Array.from({ length: k }, (_, i) => pts[Math.floor(((i + 0.5) * pts.length) / k)].slice());
  let assign = new Int32Array(pts.length);
  for (let it = 0; it < 12; it++) {
    for (let p = 0; p < pts.length; p++) {
      let best = 0, bd = Infinity;
      for (let j = 0; j < k; j++) {
        const d = (pts[p][0] - c[j][0]) ** 2 + (pts[p][1] - c[j][1]) ** 2 + (pts[p][2] - c[j][2]) ** 2;
        if (d < bd) { bd = d; best = j; }
      }
      assign[p] = best;
    }
    const sum = Array.from({ length: k }, () => [0, 0, 0, 0]);
    for (let p = 0; p < pts.length; p++) { const s = sum[assign[p]]; s[0] += pts[p][0]; s[1] += pts[p][1]; s[2] += pts[p][2]; s[3]++; }
    c = sum.map((s, j) => (s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : c[j]));
  }
  const counts = new Array(k).fill(0);
  for (const a of assign) counts[a]++;
  return c.map((rgb, j) => ({ hex: hex(rgb), share: round(counts[j] / pts.length, 2), luma: lumaOf(...rgb) }))
    .sort((a, b) => a.luma - b.luma).map(({ hex: x, share }) => ({ hex: x, share }));
}

/**
 * Texture: grain (fine high-frequency noise in flat areas), softness (edge energy)
 * and vignette (corner vs centre brightness). Rough, but comparable between refs.
 */
export function textureStats({ w, h, frames }) {
  const grain = [], sharp = [], vig = [];
  for (const f of frames) {
    const Y = new Float32Array(w * h);
    for (let i = 0, p = 0; i < f.length; i += 3, p++) Y[p] = lumaOf(f[i], f[i + 1], f[i + 2]) / 255;
    const flatNoise = [], edges = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = 4 * Y[i] - Y[i - 1] - Y[i + 1] - Y[i - w] - Y[i + w];
      const gx = Y[i + 1] - Y[i - 1], gy = Y[i + w] - Y[i - w];
      const grad = Math.hypot(gx, gy);
      edges.push(grad);
      if (grad < 0.02 && Y[i] > 0.12 && Y[i] < 0.85) flatNoise.push(Math.abs(lap));
    }
    if (flatNoise.length > 50) grain.push(mean(flatNoise));
    sharp.push(pct(edges, 95));
    const cw = Math.round(w * 0.16), ch = Math.round(h * 0.16);
    const region = (x0, y0) => { let s = 0, n = 0; for (let y = y0; y < y0 + ch; y++) for (let x = x0; x < x0 + cw; x++) { s += Y[y * w + x]; n++; } return s / n; };
    const corners = mean([region(0, 0), region(w - cw, 0), region(0, h - ch), region(w - cw, h - ch)]);
    const centre = region(Math.round(w / 2 - cw / 2), Math.round(h / 2 - ch / 2));
    if (centre > 0.08) vig.push(Math.max(0, 1 - corners / centre));
  }
  return {
    grain: round(mean(grain) ?? 0, 4),
    sharpness: round(mean(sharp) ?? 0, 4),
    vignette: round(mean(vig) ?? 0, 3), // 0 = flat, 0.3+ = obvious darkened corners (subject-dependent, treat as a hint)
  };
}

/** Average frame-to-frame change inside shots: how much the camera/subject moves. */
export function motionEnergy({ w, h, frames }, cutFrameIdx = new Set()) {
  const diffs = [];
  for (let k = 1; k < frames.length; k++) {
    if (cutFrameIdx.has(k)) continue;
    const a = frames[k - 1], b = frames[k];
    let s = 0;
    for (let i = 0; i < a.length; i += 9) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]);
    diffs.push(s / (a.length / 9) / 2 / 255);
  }
  return { motion: round(mean(diffs) ?? 0, 4), motionPeak: round(pct(diffs, 90) ?? 0, 4) };
}
