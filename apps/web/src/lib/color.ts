/** Brand color helpers. Branding sets one accent color; these keep text on it readable (WCAG 2.2 AA). */

const parse = (hex: string): [number, number, number] | null => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : null;
};

const channel = (v: number) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export function luminance(hex: string): number {
  const rgb = parse(hex);
  if (!rgb) return 0;
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** White or near-black, whichever reads better on the accent color. */
export function readableOn(accent: string): { text: string; ratio: number } {
  const white = contrastRatio(accent, '#ffffff');
  const dark = contrastRatio(accent, '#0b1220');
  return white >= dark ? { text: '#ffffff', ratio: white } : { text: '#0b1220', ratio: dark };
}

/** AA needs 4.5:1 for button text. */
export const isSafeAccent = (accent: string) =>
  parse(accent) !== null && readableOn(accent).ratio >= 4.5;
