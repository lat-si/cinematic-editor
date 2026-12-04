import React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { colors, font } from "../theme";
import type { Style, Title, Transcript, Word } from "../types";
import { barSize } from "./Finish";

/**
 * Title cards. Every style eases in with a soft blur + slight tracking change and
 * fades out; sizes scale with the canvas so 9:16 and 16:9 both read well.
 *  center   — film title, wide-tracked, centred
 *  lower    — chapter/name line, bottom-left of the picture area
 *  location — small caps place/date, top-left (documentary feel)
 *  chapter  — "01" + title
 *  quote    — italic serif line, centred
 *  credit   — tiny text sitting inside the letterbox bar
 *  big      — huge condensed impact word (hype edits)
 */
export const TitleCard: React.FC<{ title: Title; style: Style; letterbox: number | null | undefined }> = ({ title, style, letterbox }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const dur = Math.round(title.dur * fps);
  const inLen = Math.min(Math.round(0.9 * fps), dur / 3), outLen = Math.min(Math.round(0.6 * fps), dur / 3);
  const pIn = interpolate(frame, [0, inLen], [0, 1], { extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  const pOut = interpolate(frame, [dur - outLen, dur], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.in(Easing.cubic) });
  const opacity = pIn * (1 - pOut);
  const blur = 10 * (1 - pIn) + 6 * pOut;

  const t = style.type ?? {};
  const unit = Math.min(width, height) / 1080; // 1 at 1080p short side
  const upper = (s: string) => (t.titleCase === "none" ? s : s.toUpperCase());
  const titleFont = font(t.titleFont, "Cormorant Garamond");
  const body = font(t.bodyFont, "Inter");
  const track = t.titleTracking ?? 0.3;
  const { top } = barSize(width, height, letterbox);
  const safe = Math.max(top, height * 0.06);
  const kind = title.style ?? "center";

  const base: React.CSSProperties = { color: colors.white, opacity, filter: blur > 0.2 ? `blur(${blur.toFixed(1)}px)` : undefined, textShadow: "0 2px 24px rgba(0,0,0,0.45)" };
  const subStyle: React.CSSProperties = { fontFamily: body, fontWeight: 500, fontSize: 22 * unit, letterSpacing: `${0.28}em`, color: colors.dim, textTransform: "uppercase", marginTop: 18 * unit };

  if (kind === "center" || kind === "chapter" || kind === "quote") {
    const isQuote = kind === "quote";
    return (
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", textAlign: "center", padding: `0 ${width * 0.1}px` }}>
        <div style={base}>
          {kind === "chapter" && <div style={{ fontFamily: body, fontSize: 26 * unit, letterSpacing: "0.4em", color: colors.dim, marginBottom: 14 * unit }}>{String(title.n ?? 1).padStart(2, "0")}</div>}
          <div style={{
            fontFamily: titleFont, fontWeight: t.titleWeight ?? 500, fontStyle: isQuote ? "italic" : "normal",
            fontSize: (isQuote ? 58 : 84) * unit, lineHeight: 1.08,
            letterSpacing: isQuote ? "0.01em" : `${(track * (0.75 + 0.25 * pIn)).toFixed(3)}em`,
            paddingLeft: isQuote ? 0 : `${track}em`, // keep tracked text optically centred
          }}>{isQuote ? `“${title.text}”` : upper(title.text)}</div>
          {title.sub && <div style={subStyle}>{title.sub}</div>}
        </div>
      </AbsoluteFill>
    );
  }
  if (kind === "big") {
    return (
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
        <div style={{ ...base, fontFamily: font("Bebas Neue"), fontSize: 260 * unit, lineHeight: 0.9, letterSpacing: "0.02em", transform: `scale(${1.06 - 0.06 * pIn})`, textAlign: "center" }}>
          {title.text.toUpperCase()}
          {title.sub && <div style={{ ...subStyle, fontSize: 26 * unit }}>{title.sub}</div>}
        </div>
      </AbsoluteFill>
    );
  }
  if (kind === "credit") {
    return (
      <AbsoluteFill>
        <div style={{ ...base, position: "absolute", left: 0, right: 0, bottom: Math.max(12 * unit, top / 2 - 14 * unit), textAlign: "center", fontFamily: body, fontSize: 20 * unit, letterSpacing: "0.32em", textTransform: "uppercase", color: colors.dim, textShadow: "none" }}>
          {title.text}{title.sub ? <span style={{ opacity: 0.6 }}>{"  ·  "}{title.sub}</span> : null}
        </div>
      </AbsoluteFill>
    );
  }
  // lower / location
  const isLoc = kind === "location";
  const align = title.align ?? "left";
  const pos: React.CSSProperties = isLoc ? { top: safe + 36 * unit } : { bottom: safe + 48 * unit };
  return (
    <AbsoluteFill>
      <div style={{ ...base, position: "absolute", ...pos, left: width * 0.07, right: width * 0.07, textAlign: align }}>
        <div style={{ display: "inline-block", transform: `translateX(${(1 - pIn) * -18 * unit}px)` }}>
          <div style={{ fontFamily: isLoc ? body : titleFont, fontWeight: isLoc ? 600 : t.titleWeight ?? 500, fontSize: (isLoc ? 24 : 44) * unit, letterSpacing: isLoc ? "0.34em" : "0.08em", textTransform: "uppercase" }}>{title.text}</div>
          <div style={{ height: 1.5 * unit, width: `${pIn * 100}%`, background: colors.dim, margin: `${10 * unit}px 0` }} />
          {title.sub && <div style={{ ...subStyle, marginTop: 0, fontSize: 18 * unit }}>{title.sub}</div>}
        </div>
      </div>
    </AbsoluteFill>
  );
};

/** Voiceover subtitles: phrase-grouped, sit just above the bottom bar. */
export function phrases(words: Word[], maxWords = 7, gap = 0.45): { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string; n: number }[] = [];
  for (const w of words) {
    const last = out.at(-1);
    if (last && w.start - last.end < gap && last.n < maxWords && !/[.!?]$/.test(last.text)) {
      last.text += " " + w.text; last.end = w.end; last.n++;
    } else out.push({ start: w.start, end: w.end, text: w.text, n: 1 });
  }
  return out.map(({ start, end, text }) => ({ start, end: end + 0.25, text }));
}

export const Subtitles: React.FC<{ transcript: Transcript; at: number; size?: number; style: Style; letterbox: number | null | undefined }> = ({ transcript, at, size = 34, style, letterbox }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = frame / fps - at;
  const p = phrases(transcript.words).find((x) => t >= x.start && t < x.end);
  if (!p) return null;
  const unit = Math.min(width, height) / 1080;
  const { top } = barSize(width, height, letterbox);
  const o = interpolate(t, [p.start, p.start + 0.12, p.end - 0.12, p.end], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <AbsoluteFill>
      <div style={{
        position: "absolute", left: width * 0.1, right: width * 0.1, bottom: Math.max(top + 28 * unit, height * 0.07), textAlign: "center",
        fontFamily: font(style.type?.subtitleFont, "Inter"), fontWeight: 500, fontSize: size * unit, color: colors.white, opacity: o,
        textShadow: "0 1px 3px rgba(0,0,0,0.9), 0 0 18px rgba(0,0,0,0.5)",
      }}>{p.text}</div>
    </AbsoluteFill>
  );
};
