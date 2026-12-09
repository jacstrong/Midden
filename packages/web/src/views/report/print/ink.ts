/** Colours for paper: the screen's neon palette, darkened until it reads on white. */

const channel = (v: number): number => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const luminance = ([r, g, b]: number[]): number =>
  0.2126 * channel(r!) + 0.7152 * channel(g!) + 0.0722 * channel(b!);

/** WCAG contrast of a colour against white. */
export const contrastOnWhite = (rgb: number[]): number => 1.05 / (luminance(rgb) + 0.05);

const parse = (hex: string): number[] | null => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const hex = (rgb: number[]): string =>
  '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/**
 * The same hue, darkened in small steps until it has at least 4.5:1 contrast on white
 * (WCAG AA for body text). Colours that already pass, and anything that isn't `#rrggbb`, are
 * returned unchanged.
 */
export function inkOnWhite(colour: string): string {
  let rgb = parse(colour);
  if (!rgb) return colour;
  if (contrastOnWhite(rgb) >= 4.5) return colour;
  for (let i = 0; i < 40 && contrastOnWhite(rgb) < 4.5; i++) rgb = rgb.map((v) => v * 0.92);
  return hex(rgb);
}
