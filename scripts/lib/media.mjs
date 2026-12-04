// Shared ffmpeg/ffprobe helpers. Everything here only READS media; nothing writes next to an original.
import { spawnSync } from "node:child_process";

export const VIDEO_EXT = /\.(mp4|mov|m4v|mkv|webm|avi|mxf)$/i;
export const IMAGE_EXT = /\.(jpe?g|png|webp|tiff?|heic)$/i;
export const AUDIO_EXT = /\.(wav|mp3|m4a|aac|flac|aiff?|ogg)$/i;

function run(cmd, args, { binary = false, maxBuffer = 1 << 30 } = {}) {
  const r = spawnSync(cmd, args, { maxBuffer, encoding: binary ? "buffer" : "utf8" });
  if (r.error) throw r.error;
  return r;
}

export function ffprobe(file) {
  const r = run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file]);
  if (r.status !== 0) throw new Error(`ffprobe failed on ${file}: ${r.stderr}`);
  const j = JSON.parse(r.stdout);
  const v = j.streams.find((s) => s.codec_type === "video");
  const a = j.streams.find((s) => s.codec_type === "audio");
  let width = v?.width ?? 0, height = v?.height ?? 0;
  const rot = Number(v?.tags?.rotate ?? v?.side_data_list?.find((d) => d.rotation != null)?.rotation ?? 0);
  if (Math.abs(rot) % 180 === 90) [width, height] = [height, width];
  const [n, d] = (v?.avg_frame_rate ?? "0/1").split("/").map(Number);
  return {
    duration: Number(j.format?.duration ?? v?.duration ?? 0),
    width, height,
    fps: d ? +(n / d).toFixed(3) : 0,
    hasAudio: !!a,
    codec: v?.codec_name,
    pixFmt: v?.pix_fmt,
    colorTransfer: v?.color_transfer ?? null, // e.g. arib-std-b67 = HLG, smpte2084 = PQ (HDR)
  };
}

/**
 * Sample frames as small RGB buffers. Returns { w, h, frames: Uint8Array[] }.
 * `every` seconds apart (or a fixed count for still images).
 */
export function sampleFrames(file, { every = 0.5, w = 160, maxFrames = 400, crop = null } = {}) {
  const probe = ffprobe(file);
  const [srcW, srcH] = crop ? crop.split(":").map(Number) : [probe.width, probe.height];
  const h = Math.max(2, Math.round((w * srcH) / srcW / 2) * 2);
  const isStill = IMAGE_EXT.test(file);
  const vf = [crop ? `crop=${crop}` : null, isStill ? null : `fps=1/${every}`, `scale=${w}:${h}:flags=area`, "format=rgb24"]
    .filter(Boolean).join(",");
  const r = run("ffmpeg", ["-nostdin", "-v", "error", "-i", file, "-vf", vf,
    "-frames:v", String(maxFrames), "-f", "rawvideo", "-"], { binary: true });
  if (r.status !== 0) throw new Error(`frame sampling failed on ${file}: ${r.stderr}`);
  const size = w * h * 3;
  const frames = [];
  for (let o = 0; o + size <= r.stdout.length; o += size) frames.push(new Uint8Array(r.stdout.buffer, r.stdout.byteOffset + o, size));
  return { w, h, frames };
}

/** Visual cut times (seconds) using ffmpeg's scene score. */
export function sceneCuts(file, threshold = 0.22) {
  const r = run("ffmpeg", ["-nostdin", "-hide_banner", "-i", file, "-an", "-vf",
    `scale=320:-2,select='gt(scene,${threshold})',showinfo`, "-f", "null", "-"]);
  const cuts = [...r.stderr.matchAll(/pts_time:([0-9.]+)/g)].map((m) => Number(m[1]));
  // debounce: flashes / strobes can fire several cuts in a row
  return cuts.filter((t, i) => i === 0 || t - cuts[i - 1] > 0.12);
}

/** Fades to/from black (dip transitions, black title cards). */
export function blackSegments(file) {
  const r = run("ffmpeg", ["-nostdin", "-hide_banner", "-i", file, "-an", "-vf",
    "scale=320:-2,blackdetect=d=0.08:pic_th=0.92:pix_th=0.08", "-f", "null", "-"]);
  return [...r.stderr.matchAll(/black_start:([0-9.]+) black_end:([0-9.]+)/g)].map((m) => ({ from: +m[1], to: +m[2] }));
}

/** Detect baked-in letterbox/pillarbox. Returns the active picture size. */
export function activePicture(file, probe) {
  const r = run("ffmpeg", ["-nostdin", "-hide_banner", "-i", file, "-an", "-vf",
    "fps=2,cropdetect=limit=0.09:round=2:reset=0", "-frames:v", "240", "-f", "null", "-"]);
  const crops = [...r.stderr.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)].map((m) => m.slice(1, 5).map(Number));
  if (!crops.length) return { width: probe.width, height: probe.height, crop: null };
  // the most common crop across the clip, ignoring very dark shots that over-crop
  const counts = new Map();
  for (const c of crops) counts.set(c.join(":"), (counts.get(c.join(":")) ?? 0) + 1);
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  const [cw, ch] = best.split(":").map(Number);
  // only call it a letterbox if bars are a real share of the frame
  const lb = ch < probe.height * 0.94 || cw < probe.width * 0.94;
  return lb ? { width: cw, height: ch, crop: best } : { width: probe.width, height: probe.height, crop: null };
}

/** Integrated loudness (LUFS) + true peak. */
export function loudness(file) {
  const r = run("ffmpeg", ["-nostdin", "-hide_banner", "-i", file, "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"]);
  const I = r.stderr.match(/I:\s+(-?[0-9.]+) LUFS/g)?.at(-1);
  const P = r.stderr.match(/Peak:\s+(-?[0-9.]+) dBFS/g)?.at(-1);
  return { lufs: I ? Number(I.match(/-?[0-9.]+/)[0]) : null, truePeak: P ? Number(P.match(/-?[0-9.]+/)[0]) : null };
}

/** Mono float PCM at `sr` Hz. */
export function pcm(file, sr = 11025) {
  const r = run("ffmpeg", ["-nostdin", "-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", String(sr), "-f", "f32le", "-"], { binary: true });
  if (r.status !== 0 || !r.stdout.length) return null;
  const b = r.stdout;
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length - (b.length % 4)));
}

/** Contact sheet of a clip (or a folder of stills via glob). */
export function contactSheet(file, out, { cols = 6, rows = 5, w = 270, duration }) {
  const n = cols * rows;
  const every = Math.max(0.2, (duration || n) / n);
  const r = run("ffmpeg", ["-nostdin", "-v", "error", "-y", "-i", file, "-vf",
    `fps=1/${every},scale=${w}:-2,drawtext=text='%{pts\\:hms}':x=6:y=6:fontsize=14:fontcolor=white:box=1:boxcolor=black@0.5,tile=${cols}x${rows}:padding=4:color=black`,
    "-frames:v", "1", "-q:v", "3", out]);
  if (r.status !== 0) {
    // drawtext may be missing in some ffmpeg builds — retry without timestamps
    run("ffmpeg", ["-nostdin", "-v", "error", "-y", "-i", file, "-vf",
      `fps=1/${every},scale=${w}:-2,tile=${cols}x${rows}:padding=4:color=black`, "-frames:v", "1", "-q:v", "3", out]);
  }
  return out;
}

export const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
export const pct = (a, p) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))];
};
export const round = (x, d = 3) => (x == null || Number.isNaN(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
