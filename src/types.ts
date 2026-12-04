// One edit lives in projects/<id>/edit.json and follows `Edit`.
// Shot `in` times are SOURCE seconds inside that clip; everything else (titles, voiceover `at`)
// is OUTPUT seconds on the finished film. Beat counts refer to the project's music (beats.json).

export type Format = "16:9" | "9:16" | "4:5" | "1:1" | "4:3";

/** Measured look of a clip or of a reference (see scripts/lib/color.mjs). */
export type Look = {
  blackPoint: number; whitePoint: number; midtone: number; contrast?: number;
  saturation: number; warmth: number;
  shadowTint: number[]; highlightTint: number[];
};

export type Style = {
  format: { aspect: Format; letterbox: number | null; fps: number };
  pacing: { medianShot: number; shortShot: number; longShot: number; firstShot: number; acceleration: number; beatSync: number; accentSync?: number | null };
  look: Look;
  texture: { grain: number; vignette: number; halation: number; softness: number };
  transitions: { dipsPerMinute: number; opensFromBlack: boolean; endsOnBlack: boolean };
  audio: { lufs: number; musicDuckDb?: number };
  type: { titleFont?: string; titleWeight?: number; titleCase?: "upper" | "none"; titleTracking?: number; bodyFont?: string; subtitleFont?: string; accent?: string };
  sound?: Record<string, unknown>;
  notes?: string[];
};

export type Clip = {
  id: string;
  src: string; // inside public/, e.g. "media/trip/A001.mp4"
  duration: number;
  fps: number;
  width: number;
  height: number;
  hasAudio: boolean;
  look: Look;
};

export type TransitionType = "cut" | "dissolve" | "dip" | "flash" | "whip" | "blur" | "fade";
export type Transition = { type: TransitionType; dur?: number; dir?: "left" | "right" | "up" | "down" };

export type Frame = { scale?: number; x?: number; y?: number; rot?: number }; // x/y in % of frame
export type Move = { from?: Frame; to?: Frame; ease?: "linear" | "inOut" | "out" | "in" };

/** Manual grade adjustments layered on top of the automatic match to the house look. */
export type GradeAdjust = {
  match?: number; // 0–1, how far to pull footage toward the house look (default 0.85)
  exposure?: number; // stops
  contrast?: number; // −1…1
  saturation?: number; // multiplier
  warmth?: number; // −0.1…0.1 extra R−B
  tint?: number; // −0.05…0.05 extra green(+)/magenta(−)
  tints?: number; // multiplier on split-tone strength (default 1)
};

export type Shot = {
  clip: string;
  in: number; // source seconds inside the clip
  len?: number; // output seconds
  beats?: number; // length in music beats (wins over len)
  snap?: boolean; // snap end to the nearest beat (default: on when the style cuts to the beat)
  speed?: number; // constant speed (0.5 = half-speed slow motion)
  ramp?: { at: number; speed: number }[]; // speed keys across the shot, at = 0–1
  move?: Move; // push-in / drift / tilt (Ken Burns)
  focus?: { x?: number; y?: number }; // 0–1 crop focus when the clip is reframed
  flip?: boolean;
  transition?: Transition; // how this shot arrives
  audio?: number; // natural sound volume 0–1
  grade?: GradeAdjust;
  sfx?: "whoosh" | "impact" | "riser" | "hit" | "tick";
  note?: string; // for humans: why this shot is here
};

export type TitleStyle = "center" | "lower" | "chapter" | "quote" | "credit" | "big" | "location";
export type Title = { at: number; dur: number; text: string; sub?: string; style?: TitleStyle; n?: number; align?: "left" | "center" | "right" };

export type Edit = {
  title: string;
  format?: Format;
  resolution?: "1080" | "4k";
  fps?: number;
  letterbox?: number | null; // 2.39, 2, 1.85 … or null for open frame
  music?: { src: string; start?: number; volume?: number; fadeIn?: number; fadeOut?: number; duckDb?: number } | null;
  voiceover?: { src: string; at?: number; volume?: number } | null;
  captions?: { enabled?: boolean; size?: number };
  sfx?: { volume?: number; onTransitions?: boolean } | null;
  grade?: GradeAdjust;
  texture?: Partial<Style["texture"]>;
  opening?: { fromBlack?: number };
  ending?: { toBlack?: number; holdMusic?: number };
  shots: Shot[];
  titles?: Title[];
  endCard?: { text: string; sub?: string; seconds?: number } | null;
};

export type Word = { text: string; start: number; end: number };
export type Transcript = { words: Word[]; text?: string };
export type Beats = { bpm?: number; beats?: number[]; downbeats?: number[]; accents?: { t: number; strength: number }[]; sections?: { from: number; to: number; energy: string }[]; duration?: number };

export type FilmProps = { edit: Edit; clips: Clip[]; beats: Beats; transcript: Transcript; style: Style };
