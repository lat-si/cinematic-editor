import type { GradeAdjust, Look } from "../types";

/**
 * Builds the per-clip grade that pulls the clip's measured look toward the house look.
 * Output: three 33-point channel curves (an SVG feComponentTransfer "LUT-lite") + a saturation
 * matrix. Steps per channel: exposure → levels match (black/white point) → midtone gamma →
 * contrast S-curve → split-tone shadows/highlights + warmth. Every step is clamped so a weird
 * clip can't get wrecked; `match` 0 = untouched footage, 1 = full match.
 */
export type GradeCurves = { r: number[]; g: number[]; b: number[]; saturation: number };

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const POINTS = 33;

export function buildGrade(footage: Look, target: Look, adj: GradeAdjust = {}): GradeCurves {
  const m = clamp(adj.match ?? 0.85, 0, 1);
  const ev = Math.pow(2, adj.exposure ?? 0);

  const bpF = clamp(footage.blackPoint, 0, 0.3), wpF = clamp(footage.whitePoint, 0.5, 1);
  const bpT = lerp(bpF, clamp(target.blackPoint, 0, 0.2), m);
  const wpT = lerp(wpF, clamp(target.whitePoint, 0.6, 1), m);
  const span = Math.max(0.2, wpF - bpF);
  const gain = clamp((wpT - bpT) / span, 0.65, 1.6);
  const levels = (x: number) => bpT + (x - bpF) * gain;

  // midtone after levels -> gamma toward the target midtone
  const uOf = (y: number) => clamp((y - bpT) / Math.max(0.05, wpT - bpT), 0.0001, 1);
  const midF = uOf(levels(clamp(footage.midtone * ev, 0, 1)));
  const midT = uOf(lerp(levels(clamp(footage.midtone * ev, 0, 1)), target.midtone, m));
  const gamma = clamp(Math.log(midT) / Math.log(midF), 0.6, 1.6);

  const k = clamp(adj.contrast ?? 0, -1, 1);
  const contrast = (u: number) => (k >= 0 ? lerp(u, u * u * (3 - 2 * u), k) : lerp(u, 0.5 + (u - 0.5) * 0.7, -k));

  const ts = adj.tints ?? 1;
  const dS = [0, 1, 2].map((c) => clamp(((target.shadowTint[c] ?? 0) - (footage.shadowTint[c] ?? 0)) * m * ts, -0.06, 0.06));
  const dH = [0, 1, 2].map((c) => clamp(((target.highlightTint[c] ?? 0) - (footage.highlightTint[c] ?? 0)) * m * ts, -0.06, 0.06));
  const dW = clamp((target.warmth - footage.warmth) * m + (adj.warmth ?? 0), -0.12, 0.12);
  const tint = clamp(adj.tint ?? 0, -0.05, 0.05);

  const curve = (c: number) =>
    Array.from({ length: POINTS }, (_, i) => {
      const x = clamp((i / (POINTS - 1)) * ev, 0, 1);
      const y0 = levels(x);
      let u = uOf(y0);
      u = Math.pow(u, gamma);
      u = contrast(u);
      let y = bpT + u * (wpT - bpT);
      const sh = (1 - y) * (1 - y), hi = y * y, mid = 4 * y * (1 - y);
      y += dS[c] * sh + dH[c] * hi;
      if (c === 0) y += (dW / 2) * mid;
      if (c === 2) y -= (dW / 2) * mid;
      if (c === 1) y += tint * mid;
      return Math.round(clamp(y, 0, 1) * 10000) / 10000;
    });

  const sat = clamp(lerp(1, target.saturation / Math.max(0.05, footage.saturation), m) * (adj.saturation ?? 1), 0.35, 1.8);
  return { r: curve(0), g: curve(1), b: curve(2), saturation: Math.round(sat * 1000) / 1000 };
}

/** Saturation as an explicit matrix (Rec.709 weights) — works above 1, unlike some saturate() paths. */
export function saturationMatrix(s: number): string {
  const lr = 0.2126, lg = 0.7152, lb = 0.0722;
  const a = (1 - s);
  return [
    lr * a + s, lg * a, lb * a, 0, 0,
    lr * a, lg * a + s, lb * a, 0, 0,
    lr * a, lg * a, lb * a + s, 0, 0,
    0, 0, 0, 1, 0,
  ].map((x) => +x.toFixed(4)).join(" ");
}

export const mergeAdjust = (...a: (GradeAdjust | undefined)[]): GradeAdjust => {
  const out: GradeAdjust = {};
  for (const g of a) {
    if (!g) continue;
    if (g.match != null) out.match = g.match;
    if (g.exposure != null) out.exposure = (out.exposure ?? 0) + g.exposure;
    if (g.contrast != null) out.contrast = (out.contrast ?? 0) + g.contrast;
    if (g.saturation != null) out.saturation = (out.saturation ?? 1) * g.saturation;
    if (g.warmth != null) out.warmth = (out.warmth ?? 0) + g.warmth;
    if (g.tint != null) out.tint = (out.tint ?? 0) + g.tint;
    if (g.tints != null) out.tints = g.tints;
  }
  return out;
};
