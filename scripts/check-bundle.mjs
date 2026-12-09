// The case archive exporter loads only when someone exports. This fails the build if its code
// ends up in the bundle every page load downloads. Run after `pnpm build`.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dist = new URL('../packages/web/dist/', import.meta.url).pathname;
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const entry = /<script[^>]+src="\/?(assets\/[^"]+\.js)"/.exec(html)?.[1];
if (!entry) {
  console.error('check-bundle: no entry script in packages/web/dist/index.html');
  process.exit(1);
}

// Strings only the archive code contains.
const MARKERS = ['SHA256SUMS', 'renderToStaticMarkup'];
const main = readFileSync(join(dist, entry), 'utf8');
const leaked = MARKERS.filter((m) => main.includes(m));
const chunks = readdirSync(join(dist, 'assets')).filter(
  (f) => f.endsWith('.js') && `assets/${f}` !== entry,
);
const lazy = chunks.find((f) =>
  readFileSync(join(dist, 'assets', f), 'utf8').includes('SHA256SUMS'),
);

if (leaked.length) {
  console.error(
    `check-bundle: the main bundle (${entry}) contains archive code: ${leaked.join(', ')}`,
  );
  console.error('Import the archive code only through the dynamic import in ArchiveDialog.');
  process.exit(1);
}
if (!lazy) {
  console.error('check-bundle: no separate chunk holds the archive code');
  process.exit(1);
}
const kb = (f) => (readFileSync(join(dist, f)).length / 1024).toFixed(0);
console.log(
  `check-bundle: ok. Main bundle ${kb(entry)} KB; archive chunk assets/${lazy} ${kb('assets/' + lazy)} KB.`,
);
