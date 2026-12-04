import type { Beats, Clip, Edit, Shot, Style, Transition } from "../types";

export type PlacedShot = Shot & {
  index: number;
  clipData: Clip;
  start: number; // output seconds where the cut lands
  end: number;
  from: number; // first rendered frame (includes the incoming transition overlap)
  frames: number; // rendered frames (includes overlaps on both sides)
  cutFrame: number; // frame of the cut itself
  inTrans: Transition & { frames: number };
  outTrans: Transition & { frames: number };
  srcAt: (f: number) => number; // frame inside this sequence -> source seconds in the clip
};

const OVERLAP: Record<string, number> = { dissolve: 0.6, blur: 0.4, whip: 0.24, dip: 0.5, flash: 0.25, fade: 0.8, cut: 0 };
/** Types that show both shots at once (need the neighbours to overlap). */
export const overlaps = (t?: string) => t === "dissolve" || t === "blur" || t === "whip";

/** Music beats on the OUTPUT timeline (music.start shifts the track). */
export function outputBeats(edit: Edit, beats: Beats): number[] {
  const off = edit.music?.start ?? 0;
  return (beats.beats ?? []).map((b) => b - off).filter((b) => b >= -0.01);
}

function beatPeriod(beats: number[], bpm?: number) {
  if (bpm) return 60 / bpm;
  if (beats.length > 2) return (beats.at(-1)! - beats[0]) / (beats.length - 1);
  return 0.5;
}

/** Integrate a speed ramp: source seconds used after `t` output seconds of the shot. */
function makeSrcAt(shot: Shot, len: number, fps: number) {
  const keys = shot.ramp?.length ? [...shot.ramp].sort((a, b) => a.at - b.at) : null;
  const base = shot.speed ?? 1;
  if (!keys) return (f: number) => shot.in + (f / fps) * base;
  const speedAt = (u: number) => {
    if (u <= keys[0].at) return keys[0].speed;
    for (let k = 1; k < keys.length; k++) {
      if (u <= keys[k].at) {
        const p = (u - keys[k - 1].at) / (keys[k].at - keys[k - 1].at || 1);
        const e = p * p * (3 - 2 * p); // smooth ramp, no sudden lurch
        return keys[k - 1].speed + (keys[k].speed - keys[k - 1].speed) * e;
      }
    }
    return keys.at(-1)!.speed;
  };
  // precompute cumulative source time per output frame
  const n = Math.ceil(len * fps) + 2;
  const acc = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) acc[i + 1] = acc[i] + speedAt(i / (len * fps)) / fps;
  return (f: number) => {
    if (f <= 0) return shot.in + f * speedAt(0) / fps;
    if (f >= n) return shot.in + acc[n] + (f - n) * speedAt(1) / fps;
    const i = Math.floor(f);
    return shot.in + acc[i] + (acc[i + 1] - acc[i]) * (f - i);
  };
}

/**
 * Lay shots end to end. Length = `beats` (counted on the music), else `len` (snapped to the nearest
 * beat when the style cuts on the beat), else the style's median shot. The first shot uses the
 * style's opening length. Cuts are frame-exact.
 */
export function placeShots(edit: Edit, clips: Clip[], beats: Beats, style: Style, fps: number): PlacedShot[] {
  const B = outputBeats(edit, beats);
  const period = beatPeriod(B, beats.bpm);
  const snapOn = (style.pacing.beatSync ?? 0) >= 0.4 && B.length > 0;
  const nearest = (t: number) => B.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a), B[0] ?? t);
  const byId = new Map(clips.map((c) => [c.id, c]));

  const out: PlacedShot[] = [];
  let t = 0;
  edit.shots.forEach((shot, index) => {
    const clipData = byId.get(shot.clip);
    if (!clipData) throw new Error(`Shot ${index}: unknown clip "${shot.clip}". Known: ${[...byId.keys()].join(", ")}`);
    let end: number;
    if (shot.beats && B.length) {
      let k = B.findIndex((b) => b >= t - 0.06);
      if (k < 0) k = B.length;
      const target = k + shot.beats;
      end = target < B.length ? B[target] : (B.at(-1) ?? t) + (target - B.length + 1) * period;
    } else {
      const len = shot.len ?? (index === 0 ? style.pacing.firstShot : style.pacing.medianShot);
      end = t + len;
      const n = nearest(end);
      if ((shot.snap ?? snapOn) && B.length && Math.abs(n - end) < Math.min(0.35, period * 0.6) && n > t + 0.2) end = n;
    }
    const startF = Math.round(t * fps), endF = Math.max(startF + 1, Math.round(end * fps));
    const tr = shot.transition ?? { type: index === 0 && style.transitions.opensFromBlack ? "fade" : "cut" };
    const trFrames = Math.round((tr.dur ?? OVERLAP[tr.type] ?? 0) * fps);
    out.push({
      ...shot, index, clipData,
      start: startF / fps, end: endF / fps,
      from: startF, frames: endF - startF, cutFrame: startF,
      inTrans: { ...tr, frames: trFrames }, outTrans: { type: "cut", frames: 0 },
      srcAt: () => 0,
    });
    t = endF / fps;
  });

  // centre overlapping transitions on the cut: incoming starts half early, outgoing ends half late
  for (let i = 0; i < out.length; i++) {
    const s = out[i];
    const half = overlaps(s.inTrans.type) && i > 0 ? Math.floor(s.inTrans.frames / 2) : 0;
    const prev = out[i - 1];
    if (prev && overlaps(s.inTrans.type)) {
      prev.outTrans = { ...s.inTrans };
      prev.frames += s.inTrans.frames - half;
    }
    s.from -= half;
    s.frames += half;
  }
  for (const s of out) {
    const lead = s.cutFrame - s.from; // frames shown before the cut point
    const len = (s.from + s.frames - s.cutFrame) / fps;
    const base = makeSrcAt(s, len, fps);
    s.srcAt = (f: number) => base(f - lead);
  }
  return out;
}

export const totalFrames = (shots: PlacedShot[], edit: Edit, fps: number) => {
  const last = shots.at(-1);
  const body = last ? last.cutFrame + Math.round((last.end - last.start) * fps) : fps;
  return body + Math.round((edit.endCard ? edit.endCard.seconds ?? 2.5 : 0) * fps);
};

export const sizeFor = (format: string, res?: string) => {
  const k = res === "4k" ? 2 : 1;
  const map: Record<string, [number, number]> = { "16:9": [1920, 1080], "9:16": [1080, 1920], "4:5": [1080, 1350], "1:1": [1080, 1080], "4:3": [1440, 1080] };
  const [w, h] = map[format] ?? map["16:9"];
  return { width: w * k, height: h * k };
};
