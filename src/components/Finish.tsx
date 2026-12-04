import React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { PlacedShot } from "../lib/timeline";

/** Animated film grain: fractal noise re-seeded every frame, overlay-blended. */
export const Grain: React.FC<{ amount: number }> = ({ amount }) => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  if (amount <= 0) return null;
  // grain size scales with resolution so 4K doesn't look finer than 1080
  const freq = 0.9 * (1080 / Math.min(width, height));
  return (
    <AbsoluteFill style={{ mixBlendMode: "overlay", opacity: Math.min(1, amount) * 0.55, pointerEvents: "none" }}>
      <svg width={width} height={height}>
        <filter id="grain" x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency={freq} numOctaves={2} seed={frame % 997} stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
          <feComponentTransfer>
            <feFuncA type="linear" slope="1" />
          </feComponentTransfer>
        </filter>
        <rect width="100%" height="100%" filter="url(#grain)" />
      </svg>
    </AbsoluteFill>
  );
};

export const Vignette: React.FC<{ amount: number }> = ({ amount }) =>
  amount <= 0 ? null : (
    <AbsoluteFill style={{
      pointerEvents: "none",
      background: `radial-gradient(ellipse 75% 70% at 50% 50%, rgba(0,0,0,0) 55%, rgba(0,0,0,${Math.min(0.85, amount * 0.9)}) 100%)`,
    }} />
  );

/** Black bars for a wider aspect inside the canvas (e.g. 2.39:1 inside 16:9). */
export function barSize(width: number, height: number, ratio: number | null | undefined) {
  if (!ratio) return { top: 0, side: 0 };
  const h = width / ratio;
  if (h < height) return { top: Math.round((height - h) / 2), side: 0 };
  const w = height * ratio;
  return { top: 0, side: Math.round((width - w) / 2) };
}

export const Letterbox: React.FC<{ ratio: number | null | undefined }> = ({ ratio }) => {
  const { width, height } = useVideoConfig();
  const { top, side } = barSize(width, height, ratio);
  if (!top && !side) return null;
  const bar: React.CSSProperties = { position: "absolute", background: "#000" };
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {top > 0 && <><div style={{ ...bar, left: 0, right: 0, top: 0, height: top }} /><div style={{ ...bar, left: 0, right: 0, bottom: 0, height: top }} /></>}
      {side > 0 && <><div style={{ ...bar, top: 0, bottom: 0, left: 0, width: side }} /><div style={{ ...bar, top: 0, bottom: 0, right: 0, width: side }} /></>}
    </AbsoluteFill>
  );
};

/**
 * Non-overlapping transitions drawn as a full-frame wash around each cut:
 * dip (to black and back), flash (white pop), fade (from black at the start of a shot).
 * Plus the film's opening fade-in and closing fade-out.
 */
export const Washes: React.FC<{ shots: PlacedShot[]; fromBlack: number; toBlack: number; endFrame: number }> = ({ shots, fromBlack, toBlack, endFrame }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  let black = 0, white = 0;
  for (const s of shots) {
    const t = s.inTrans, c = s.cutFrame, n = Math.max(1, t.frames);
    if (t.type === "dip") black = Math.max(black, interpolate(frame, [c - n / 2, c, c + n / 2], [0, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
    if (t.type === "flash") white = Math.max(white, interpolate(frame, [c - 2, c, c + n], [0, 0.95, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.quad) }));
    if (t.type === "fade" && s.index > 0) black = Math.max(black, interpolate(frame, [c - 1, c, c + n], [0, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  }
  if (fromBlack > 0) black = Math.max(black, interpolate(frame, [0, fromBlack * fps], [1, 0], { extrapolateRight: "clamp", easing: Easing.in(Easing.quad) }));
  if (toBlack > 0) black = Math.max(black, interpolate(frame, [endFrame - toBlack * fps, endFrame], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.quad) }));
  return (
    <>
      {black > 0 && <AbsoluteFill style={{ background: "#000", opacity: black }} />}
      {white > 0 && <AbsoluteFill style={{ background: "#fff", opacity: white, mixBlendMode: "screen" }} />}
    </>
  );
};
