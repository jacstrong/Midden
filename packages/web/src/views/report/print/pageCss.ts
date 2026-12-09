/**
 * The `@page` rules for the print copy: page size and margins, and the furniture printed in
 * the page margins of every page but the cover: the classification banner at the top, the
 * case at the bottom left, and "Page n of N" at the bottom right.
 */
import { PAGE_SIZE_CSS, type PageSize, type PrintStyle } from './printPrefs';
import { tlpColour } from './tlp';

export interface PageCssInput {
  page: PageSize;
  style: PrintStyle;
  classification: string;
  /** Case name and number, as the footer shows them. */
  caseLine: string;
}

/**
 * A CSS string literal. Quotes and backslashes are escaped, line breaks become spaces, and
 * anything that could end the style element or a rule is written as a CSS escape.
 */
export function cssString(text: string): string {
  const body = text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\"<>{}]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `);
  return `"${body}"`;
}

const THEME = {
  paper: { page: '#ffffff', meta: '#555555', rule: '#999999' },
  cyber: { page: '#06080e', meta: '#768ca3', rule: 'rgba(34, 232, 255, 0.45)' },
} as const;

export function pageCss({ page, style, classification, caseLine }: PageCssInput): string {
  const t = THEME[style];
  const tlp = tlpColour(classification);
  // The app's --mono stack; custom properties don't reach the page margins.
  const mono = `"JetBrains Mono", "IBM Plex Mono", "Cascadia Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  // TLP labels are their colour on black whatever the theme; other markings are plain text.
  const label = classification.replace(/\s+/g, ' ').trim();
  const banner = label
    ? tlp
      ? // A margin box fills the whole margin's width, so it is sized to the label (monospace:
        // one ch per character, plus letter spacing and padding) to make a badge, not a band.
        `content: ${cssString(classification)}; color: ${tlp}; background: #000; padding: 0; height: 5.5mm; line-height: 5.5mm; text-align: center; vertical-align: middle; width: calc(${label.length}ch + ${(label.length * 0.08).toFixed(2)}em + 6mm);`
      : `content: ${cssString(classification)}; color: ${style === 'cyber' ? '#22e8ff' : '#000'};`
    : '';
  const box = (rules: string): string =>
    `${rules} font-family: ${mono}; -webkit-print-color-adjust: exact; print-color-adjust: exact;`;
  return [
    `@page {`,
    `  size: ${PAGE_SIZE_CSS[page]};`,
    `  margin: 18mm 15mm 18mm;`,
    // The margins take the theme's background too, not the browser's default canvas.
    `  background: ${t.page};`,
    banner &&
      `  @top-center { ${box(`${banner} font-size: 8.5pt; font-weight: 700; letter-spacing: 0.08em; vertical-align: bottom; margin-bottom: 4mm;`)} }`,
    caseLine.trim() &&
      `  @bottom-left { ${box(`content: ${cssString(caseLine)}; color: ${t.meta}; font-size: 7.5pt; vertical-align: top; margin-top: 4mm; border-top: 0.5pt solid ${t.rule};`)} }`,
    `  @bottom-right { ${box(`content: "Page " counter(page) " of " counter(pages); color: ${t.meta}; font-size: 7.5pt; vertical-align: top; margin-top: 4mm; border-top: 0.5pt solid ${t.rule};`)} }`,
    `}`,
    // Firefox paints the page background only inside the margin, leaving white bars round a
    // dark page, and has no margin boxes. There the page has no margin: the print copy pads
    // itself on every page instead and repeats its own banner and footer (print.css).
    `@supports (-moz-appearance: none) {`,
    `  @page { margin: 0; }`,
    `}`,
    // The cover carries its own title and classification.
    `@page :first {`,
    `  @top-center { content: none; }`,
    `  @bottom-left { content: none; }`,
    `  @bottom-right { content: none; }`,
    `}`,
  ]
    .filter(Boolean)
    .join('\n');
}
