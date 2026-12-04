import * as Bebas from "@remotion/google-fonts/BebasNeue";
import * as Cormorant from "@remotion/google-fonts/CormorantGaramond";
import * as Inter from "@remotion/google-fonts/Inter";
import * as Playfair from "@remotion/google-fonts/PlayfairDisplay";
import * as Instrument from "@remotion/google-fonts/InstrumentSerif";
import * as SpaceGrotesk from "@remotion/google-fonts/SpaceGrotesk";
import * as DMMono from "@remotion/google-fonts/DMMono";
import * as Fraunces from "@remotion/google-fonts/Fraunces";
import * as Syne from "@remotion/google-fonts/Syne";
import * as Manrope from "@remotion/google-fonts/Manrope";
import * as Oswald from "@remotion/google-fonts/Oswald";

/** Fonts a style can name in style/blend.json -> type.*. Only the ones used get downloaded. */
const FONTS: Record<string, { loadFont: (...a: any[]) => { fontFamily: string }; getInfo: () => { fonts: Record<string, Record<string, unknown>> } }> = {
  "Bebas Neue": Bebas, "Cormorant Garamond": Cormorant, Inter, "Playfair Display": Playfair,
  "Instrument Serif": Instrument, "Space Grotesk": SpaceGrotesk, "DM Mono": DMMono, Fraunces,
  Syne, Manrope, Oswald,
};
export const FONT_NAMES = Object.keys(FONTS);

const cache = new Map<string, string>();
export function font(name?: string, fallback = "Inter"): string {
  const key = name && FONTS[name] ? name : fallback;
  if (!cache.has(key)) {
    // only the weights the templates use — loading every weight stalls renders
    const have = Object.keys(FONTS[key].getInfo().fonts.normal ?? {});
    const weights = ["400", "500", "600"].filter((w) => have.includes(w));
    const r = FONTS[key].loadFont("normal", { subsets: ["latin"], weights: weights.length ? weights : [have[0]] });
    cache.set(key, r.fontFamily);
  }
  return cache.get(key)!;
}

export const colors = { black: "#000", white: "#F5F2EC", dim: "rgba(245,242,236,0.72)" };
