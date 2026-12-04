import React, { useMemo } from "react";
import { AbsoluteFill, Audio, CalculateMetadataFunction, Sequence, interpolate, staticFile, useVideoConfig } from "remotion";
import { ShotView } from "./components/ShotView";
import { Grain, Letterbox, Vignette, Washes } from "./components/Finish";
import { Subtitles, TitleCard } from "./components/Titles";
import { placeShots, sizeFor, totalFrames } from "./lib/timeline";
import type { FilmProps } from "./types";

const fpsOf = (p: FilmProps) => p.edit.fps ?? p.style.format.fps ?? 24;
const letterboxOf = (p: FilmProps) => (p.edit.letterbox !== undefined ? p.edit.letterbox : p.style.format.letterbox);

export const calculateMetadata: CalculateMetadataFunction<FilmProps> = ({ props }) => {
  const fps = fpsOf(props);
  const shots = placeShots(props.edit, props.clips, props.beats, props.style, fps);
  const { width, height } = sizeFor(props.edit.format ?? props.style.format.aspect, props.edit.resolution);
  return { fps, width, height, durationInFrames: Math.max(1, totalFrames(shots, props.edit, fps)) };
};

const SFX: Record<string, string> = { whoosh: "brand/sfx/whoosh.wav", impact: "brand/sfx/impact.wav", riser: "brand/sfx/riser.wav", hit: "brand/sfx/hit.wav", tick: "brand/sfx/tick.wav" };

export const Film: React.FC<FilmProps> = (props) => {
  const { edit, clips, beats, style, transcript } = props;
  const { fps, durationInFrames } = useVideoConfig();
  const shots = useMemo(() => placeShots(edit, clips, beats, style, fps), [edit, clips, beats, style, fps]);
  const lb = letterboxOf(props);
  const tex = { ...style.texture, ...edit.texture };
  const endCardFrames = edit.endCard ? Math.round((edit.endCard.seconds ?? 2.5) * fps) : 0;
  const bodyEnd = durationInFrames - endCardFrames;
  const fromBlack = edit.opening?.fromBlack ?? (style.transitions.opensFromBlack ? 0.8 : 0);
  const toBlack = edit.ending?.toBlack ?? (style.transitions.endsOnBlack ? 1.0 : 0);

  // ---- music: fades + ducking under the voiceover ----
  const music = edit.music;
  const vo = edit.voiceover;
  const duck = useMemo(() => {
    const db = music?.duckDb ?? style.audio.musicDuckDb ?? -12;
    const low = Math.pow(10, db / 20);
    const arr = new Float32Array(durationInFrames).fill(1);
    if (!vo || !transcript.words.length) return arr;
    for (const w of transcript.words) {
      const a = Math.max(0, Math.floor((w.start + (vo.at ?? 0) - 0.25) * fps));
      const b = Math.min(durationInFrames, Math.ceil((w.end + (vo.at ?? 0) + 0.35) * fps));
      for (let f = a; f < b; f++) arr[f] = low;
    }
    const sm = new Float32Array(durationInFrames); // ~0.25s smoothing so ducking breathes
    const k = Math.round(fps * 0.25);
    for (let f = 0; f < durationInFrames; f++) { let s = 0, n = 0; for (let j = f - k; j <= f + k; j++) if (j >= 0 && j < durationInFrames) { s += arr[j]; n++; } sm[f] = s / n; }
    return sm;
  }, [music, vo, transcript, durationInFrames, fps, style.audio.musicDuckDb]);
  const musicVol = (f: number) => {
    const v = music?.volume ?? 0.9;
    const fi = (music?.fadeIn ?? 0.5) * fps, fo = (music?.fadeOut ?? 2) * fps;
    const env = interpolate(f, [0, Math.max(1, fi), durationInFrames - Math.max(1, fo), durationInFrames], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
    return v * env * (duck[f] ?? 1);
  };

  const sfxVol = edit.sfx === null ? 0 : edit.sfx?.volume ?? 0.45;
  const sfxCues: { frame: number; src: string }[] = [];
  if (sfxVol > 0) {
    for (const s of shots) {
      if (s.sfx) sfxCues.push({ frame: Math.max(0, s.cutFrame - (s.sfx === "riser" ? Math.round(1.6 * fps) : s.sfx === "whoosh" ? Math.round(0.18 * fps) : 0)), src: SFX[s.sfx] });
      else if (edit.sfx?.onTransitions !== false) {
        if (s.inTrans.type === "whip") sfxCues.push({ frame: Math.max(0, s.cutFrame - Math.round(0.18 * fps)), src: SFX.whoosh });
        if (s.inTrans.type === "flash") sfxCues.push({ frame: s.cutFrame, src: SFX.impact });
      }
    }
  }

  return (
    <AbsoluteFill style={{ background: "#000" }}>
      {shots.map((s) => (
        <Sequence key={s.index} from={s.from} durationInFrames={s.frames} name={`${s.index} ${s.clip}${s.note ? " — " + s.note : ""}`}>
          <ShotView shot={s} edit={edit} style={style} halation={tex.halation ?? 0} softness={tex.softness ?? 0} />
        </Sequence>
      ))}
      <Vignette amount={tex.vignette ?? 0} />
      <Grain amount={tex.grain ?? 0} />
      <Washes shots={shots} fromBlack={fromBlack} toBlack={toBlack} endFrame={bodyEnd} />
      <Letterbox ratio={lb} />
      {(edit.titles ?? []).map((t, i) => (
        <Sequence key={`t${i}`} from={Math.round(t.at * fps)} durationInFrames={Math.max(1, Math.round(t.dur * fps))} name={`title: ${t.text}`}>
          <TitleCard title={t} style={style} letterbox={lb} />
        </Sequence>
      ))}
      {vo && edit.captions?.enabled && <Subtitles transcript={transcript} at={vo.at ?? 0} size={edit.captions.size} style={style} letterbox={lb} />}
      {edit.endCard && (
        <Sequence from={bodyEnd} durationInFrames={endCardFrames} name="end card">
          <EndCard text={edit.endCard.text} sub={edit.endCard.sub} frames={endCardFrames} style={style} />
        </Sequence>
      )}

      {music && <Audio src={staticFile(music.src)} trimBefore={Math.round((music.start ?? 0) * fps)} volume={musicVol} />}
      {vo && (
        <Sequence from={Math.round((vo.at ?? 0) * fps)} name="voiceover">
          <Audio src={staticFile(vo.src)} volume={vo.volume ?? 1} />
        </Sequence>
      )}
      {sfxCues.map((c, i) => (
        <Sequence key={`sfx${i}`} from={c.frame} durationInFrames={Math.round(2.5 * fps)} name="sfx">
          <Audio src={staticFile(c.src)} volume={sfxVol} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};

const EndCard: React.FC<{ text: string; sub?: string; frames: number; style: FilmProps["style"] }> = ({ text, sub, frames, style }) => {
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill style={{ background: "#000" }}>
      <TitleCard title={{ at: 0, dur: frames / fps, text, sub, style: "center" }} style={style} letterbox={null} />
    </AbsoluteFill>
  );
};
