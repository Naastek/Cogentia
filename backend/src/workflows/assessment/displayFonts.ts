import { displayFontData } from './fonts/displayFontData.js';
import { fixedDisplayCodepoints } from './fonts/coverage.js';

const fixed = new Set(fixedDisplayCodepoints);

/** Embed only Unicode blocks used by the name; fixed headings have their own subset. */
export function assessmentDisplayFontStyles(name: string): string {
  const blocks = new Set<number>();
  for (const character of name) {
    const point = character.codePointAt(0)!;
    if (point >= 0x250 && !fixed.has(point)) blocks.add(Math.floor(point / 256));
  }
  const face = (key: string, range: string) => `@font-face { font-family: "Assessment Display"; font-style: normal; font-weight: 600; font-display: block; src: url(data:font/woff2;base64,${displayFontData[key]}) format("woff2"); unicode-range: ${range}; }`;
  return [
    face('latin', 'U+0-24F'),
    ...Array.from(blocks).filter(block => displayFontData[String(block)]).map(block => face(String(block), `U+${(block * 256).toString(16)}-${(block * 256 + 255).toString(16)}`)),
    face('fixed', fixedDisplayCodepoints.map(point => `U+${point.toString(16)}`).join(','))
  ].join('\n');
}
