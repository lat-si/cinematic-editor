import React, { useMemo } from "react";
import { AbsoluteFill, Easing, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { PlacedShot } from "../lib/timeline";
import { buildGrade, mergeAdjust, saturationMatrix } from "../lib/grade";
import type { Edit, Frame, Style } from "../types";

const EASE = { linear: Easing.linear, inOut: Easing.inOut(Easing.cubic), out: Easing.out(Easing.cubic), in: Easing.in(Easing.cubic) };

/** SVG filter = the shot's grade (curves + saturation), in sRGB space. */
export const GradeFilter: React.FC<{ id: string; shot: PlacedShot; edit: Edit; style: Style }> = ({ id, shot, edit, style }) => {
  const g = useMemo(
    () => buildGrade(shot.clipData.look, style.look, mergeAdjust(edit.grade, shot.grade)),
    [shot, edit.grade, style.look],
  );
  return (
    <svg width="0" height="0" style={{ position: "absolute" }}>
      <defs>
        <filter id={id} colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
          <feComponentTransfer>
            <feFuncR type="table" tableValues={g.r.join(" ")} />
            <feFuncG type="table" tableValues={g.g.join(" ")} />
            <feFuncB type="table" tableValues={g.b.join(" ")} />
          </feComponentTransfer>
          <feColorMatrix type="matrix" values={saturationMatrix(g.saturation)} />
        </filter>
      </defs>
    </svg>
  );
};

const frameTransform = (a: Frame = {}, b: Frame = {}, p: number, flip?: boolean) => {
  const L = (k: keyof Frame, d: number) => (a[k] ?? d) + ((b[k] ?? a[k] ?? d) - (a[k] ?? d)) * p;
  return `translate(${L("x", 0)}%, ${L("y", 0)}%) rotate(${L("rot", 0)}deg) scale(${L("scale", 1) * (flip ? -1 : 1)}, ${L("scale", 1)})`;
};

/** Ramped shots are cut into short constant-speed chunks so source time follows the curve.
 * (Remotion media time = (trimBefore + frame × playbackRate) / fps.) */
const CHUNK = 3;

export const ShotView: React.FC<{ shot: PlacedShot; edit: Edit; style: Style; halation: number; softness: number }> = ({ shot, edit, style, halation, softness }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const id = `grade-${shot.index}`;
  const clip = shot.clipData;
  const src = staticFile(clip.src);
  const ramped = !!shot.ramp?.length;
  const lead = shot.cutFrame - shot.from;
  const tailOut = shot.outTrans.frames;
  const bodyEnd = shot.frames - tailOut;

  // motion across the visible body of the shot (Ken Burns / push-in)
  const p = interpolate(frame, [lead, Math.max(lead + 1, bodyEnd)], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: EASE[shot.move?.ease ?? "inOut"] });
  const transform = frameTransform(shot.move?.from, shot.move?.to, p, shot.flip);

  // transitions: incoming dissolve/blur/whip draw over the outgoing shot
  const tIn = shot.inTrans, tOut = shot.outTrans;
  let opacity = 1, blur = softness * 1.2, tx = 0, ty = 0;
  if (lead > 0 && (tIn.type === "dissolve" || tIn.type === "blur" || tIn.type === "whip")) {
    const q = interpolate(frame, [0, tIn.frames], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.sin) });
    if (tIn.type === "dissolve") opacity = q;
    if (tIn.type === "blur") { opacity = q; blur += 24 * (1 - q); }
    if (tIn.type === "whip") {
      opacity = interpolate(q, [0.35, 0.6], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
      const dir = tIn.dir ?? "left";
      const d = (1 - q) * 100 * (dir === "left" || dir === "up" ? 1 : -1);
      if (dir === "left" || dir === "right") tx = d; else ty = d;
      blur += 40 * Math.sin(Math.PI * q);
    }
  }
  if (tailOut > 0 && (tOut.type === "blur" || tOut.type === "whip")) {
    const q = interpolate(frame, [bodyEnd, shot.frames], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.sin) });
    if (tOut.type === "blur") blur += 24 * q;
    if (tOut.type === "whip") {
      const dir = tOut.dir ?? "left";
      const d = -q * 100 * (dir === "left" || dir === "up" ? 1 : -1);
      if (dir === "left" || dir === "right") tx = d; else ty = d;
      blur += 40 * Math.sin(Math.PI * q);
    }
  }

  const fx = shot.focus?.x ?? 0.5, fy = shot.focus?.y ?? 0.5;
  const videoStyle: React.CSSProperties = { width: "100%", height: "100%", objectFit: "cover", objectPosition: `${fx * 100}% ${fy * 100}%` };
  const vol = ramped || (shot.speed ?? 1) !== 1 ? 0 : shot.audio ?? 0;
  // fade natural sound in/out with the visible part of the shot
  const volume = (f: number) => vol * interpolate(f, [0, 4, shot.frames - 4, shot.frames], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  const video = (key: string, extra: React.CSSProperties = {}, muted = false) => {
    if (!ramped) {
      const rate = shot.speed ?? 1;
      const startSrc = Math.max(0, shot.srcAt(0));
      return (
        <OffthreadVideo key={key} src={src} trimBefore={Math.round(startSrc * fps)} playbackRate={rate}
          muted={muted || vol === 0} volume={volume} style={{ ...videoStyle, ...extra }} />
      );
    }
    const chunks = [];
    for (let c = 0; c < shot.frames; c += CHUNK) {
      const len = Math.min(CHUNK, shot.frames - c);
      const s0 = Math.max(0, shot.srcAt(c)), s1 = Math.max(0, shot.srcAt(c + len));
      const rate = Math.max(0.05, ((s1 - s0) * fps) / len);
      chunks.push(
        <Sequence key={`${key}-${c}`} from={c} durationInFrames={len} layout="none">
          <OffthreadVideo src={src} trimBefore={Math.round(s0 * fps)} playbackRate={rate} muted style={{ ...videoStyle, ...extra }} />
        </Sequence>,
      );
    }
    return <>{chunks}</>;
  };

  return (
    <AbsoluteFill style={{ opacity, overflow: "hidden" }}>
      <GradeFilter id={id} shot={shot} edit={edit} style={style} />
      <AbsoluteFill style={{ transform: `translate(${tx}%, ${ty}%) ${transform}`, filter: `url(#${id})${blur > 0.2 ? ` blur(${blur.toFixed(1)}px)` : ""}` }}>
        {video("main")}
      </AbsoluteFill>
      {halation > 0 && (
        // halation: blurred, thresholded copy of the highlights, warm-tinted, screened back on
        <AbsoluteFill style={{
          transform: `translate(${tx}%, ${ty}%) ${transform}`, mixBlendMode: "screen", opacity: Math.min(0.9, halation),
          filter: `url(#${id}) brightness(0.9) contrast(3.2) blur(${Math.round(width / 90)}px) sepia(1) saturate(4) hue-rotate(-28deg)`,
        }}>
          {video("halo", {}, true)}
        </AbsoluteFill>
      )}
      {void height}
    </AbsoluteFill>
  );
};
