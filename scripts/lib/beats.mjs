// Tempo + beat tracking from raw PCM. Spectral-flux onsets -> autocorrelation tempo ->
// dynamic-programming beat tracker (Ellis 2007). Good enough to cut on; always eyeball it.
import { round } from "./media.mjs";

const SR = 11025, N = 1024, HOP = 256;
export const ONSET_FPS = SR / HOP; // ~43 frames/s (23ms resolution)
// Flux peaks while the onset is in the first half of the analysis window, so frame times run
// early by about half a window. Measured on click tracks; added back to every reported time.
const LATENCY = (N / 2 + HOP / 2) / SR;

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}

/** Onset strength envelope (log-magnitude spectral flux, half-wave rectified). */
export function onsetEnvelope(x) {
  const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const frames = Math.max(0, Math.floor((x.length - N) / HOP));
  const env = new Float32Array(frames);
  const rms = new Float32Array(frames);
  let prev = new Float32Array(N / 2);
  const re = new Float32Array(N), im = new Float32Array(N);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = 0; i < N; i++) { const s = x[f * HOP + i]; re[i] = s * win[i]; im[i] = 0; e += s * s; }
    rms[f] = Math.sqrt(e / N);
    fft(re, im);
    let flux = 0;
    const mag = new Float32Array(N / 2);
    for (let k = 1; k < N / 2; k++) {
      mag[k] = Math.log1p(100 * Math.hypot(re[k], im[k]));
      const d = mag[k] - prev[k];
      if (d > 0) flux += d;
    }
    env[f] = flux;
    prev = mag;
  }
  // remove slow trend, normalise
  const out = new Float32Array(frames);
  const w = Math.round(ONSET_FPS * 0.5);
  let s = 0;
  for (let i = 0; i < frames; i++) {
    s += env[i] - (i - 2 * w >= 0 ? env[i - 2 * w] : 0);
    const localMean = s / Math.min(i + 1, 2 * w);
    out[i] = Math.max(0, env[i] - localMean);
  }
  let sd = 0; for (const v of out) sd += v * v; sd = Math.sqrt(sd / (frames || 1)) || 1;
  for (let i = 0; i < frames; i++) out[i] /= sd;
  return { env: out, rms };
}

/** Tempo in BPM via autocorrelation weighted toward ~110 BPM. */
export function estimateTempo(env, min = 60, max = 180) {
  const lo = Math.floor((60 * ONSET_FPS) / max), hi = Math.ceil((60 * ONSET_FPS) / min);
  let best = lo, bestScore = -Infinity;
  const ac = (lag) => { let s = 0; for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag]; return s / (env.length - lag || 1); };
  for (let lag = lo; lag <= hi; lag++) {
    const bpm = (60 * ONSET_FPS) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 110) / 0.9) ** 2);
    if (ac(lag) * prior > bestScore) { bestScore = ac(lag) * prior; best = lag; }
  }
  // parabolic refinement of the peak for sub-frame lag
  const [a, b, c] = [ac(best - 1), ac(best), ac(best + 1)];
  const d = a - 2 * b + c;
  const lag = d < 0 ? best + (0.5 * (a - c)) / d : best;
  return (60 * ONSET_FPS) / lag;
}

/** Dynamic-programming beat tracker. Returns beat times in seconds. */
export function trackBeats(env, bpm, tightness = 100) {
  const period = (60 * ONSET_FPS) / bpm;
  const n = env.length;
  const score = new Float32Array(n), back = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let best = 0, arg = -1;
    const from = Math.max(0, Math.round(i - 2 * period)), to = Math.round(i - period / 2);
    for (let j = from; j <= to; j++) {
      const v = score[j] - tightness * Math.log((i - j) / period) ** 2;
      if (v > best || arg < 0) { best = v; arg = j; }
    }
    score[i] = env[i] + (arg >= 0 ? best : 0);
    back[i] = arg;
  }
  // start from the best-scoring frame in the last period
  let i = 0, bv = -Infinity;
  for (let k = Math.max(0, Math.floor(n - period)); k < n; k++) if (score[k] > bv) { bv = score[k]; i = k; }
  const beats = [];
  while (i >= 0) { beats.push(i / ONSET_FPS + LATENCY); i = back[i]; }
  return beats.reverse();
}

/** Strong hits (drops, impacts) = onset peaks well above the local level. */
export function accents(env, rms, count = 24) {
  const peaks = [];
  for (let i = 2; i < env.length - 2; i++) {
    if (env[i] > 2.2 && env[i] >= env[i - 1] && env[i] >= env[i + 1] && env[i] >= env[i - 2] && env[i] >= env[i + 2]) peaks.push({ t: i / ONSET_FPS + LATENCY, s: env[i] });
  }
  const chosen = [];
  for (const p of peaks.sort((a, b) => b.s - a.s)) {
    if (chosen.every((c) => Math.abs(c.t - p.t) > 0.5)) chosen.push(p);
    if (chosen.length >= count) break;
  }
  return chosen.sort((a, b) => a.t - b.t).map((p) => ({ t: round(p.t, 3), strength: round(p.s, 2) }));
}

/** Energy sections: where the track gets loud/quiet (builds, drops, breakdowns). */
export function sections(rms, minLen = 4) {
  const per = Math.round(ONSET_FPS); // 1s blocks
  const blocks = [];
  for (let i = 0; i < rms.length; i += per) {
    let s = 0, n = 0;
    for (let j = i; j < Math.min(rms.length, i + per); j++) { s += rms[j]; n++; }
    blocks.push(s / n);
  }
  const max = Math.max(...blocks, 1e-6);
  const lv = blocks.map((b) => (b / max < 0.35 ? "low" : b / max < 0.7 ? "mid" : "high"));
  const out = [];
  for (let i = 0; i < lv.length; i++) {
    const last = out.at(-1);
    if (last && last.energy === lv[i]) last.to = i + 1;
    else out.push({ from: i, to: i + 1, energy: lv[i] });
  }
  // merge short blips into neighbours
  const merged = [];
  for (const s of out) {
    const last = merged.at(-1);
    if (last && s.to - s.from < minLen) last.to = s.to;
    else merged.push({ ...s });
  }
  return merged;
}

export function analyzeMusic(x) {
  if (!x || x.length < SR * 3) return null;
  const { env, rms } = onsetEnvelope(x);
  let bpm = estimateTempo(env);
  const beats = trackBeats(env, bpm);
  // refine tempo from the tracked beats
  if (beats.length > 8) {
    // least-squares fit of beat time vs beat index = the steady period
    const n = beats.length, mx = (n - 1) / 2, my = beats.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0;
    beats.forEach((t, k) => { num += (k - mx) * (t - my); den += (k - mx) ** 2; });
    bpm = 60 / (num / den);
  }
  // bars: assume 4/4; pick the phase whose downbeats carry the most onset energy
  let phase = 0, bestE = -1;
  for (let p = 0; p < 4; p++) {
    let e = 0;
    for (let k = p; k < beats.length; k += 4) e += env[Math.round(beats[k] * ONSET_FPS)] ?? 0;
    if (e > bestE) { bestE = e; phase = p; }
  }
  return {
    bpm: round(bpm, 1),
    beats: beats.map((b) => round(b, 3)),
    downbeats: beats.filter((_, k) => k % 4 === phase).map((b) => round(b, 3)),
    accents: accents(env, rms),
    sections: sections(rms),
  };
}

/** Share of cut times that land within `tol` seconds of a beat. */
export function cutsOnBeat(cuts, beats, tol = 0.09) {
  if (!cuts.length || !beats?.length) return null;
  let hit = 0;
  for (const c of cuts) if (beats.some((b) => Math.abs(b - c) <= tol)) hit++;
  return round(hit / cuts.length, 2);
}
