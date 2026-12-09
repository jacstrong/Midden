// Code that loads only when someone uses it (the case archive exporter, kiosks and the attack
// replay) must stay out of the bundle every page load downloads. This fails the build if it
// ends up there, or if it isn't in a chunk of its own. Run after `pnpm build`.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dist = new URL('../packages/web/dist/', import.meta.url).pathname;
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const entry = /<script[^>]+src="\/?(assets\/[^"]+\.js)"/.exec(html)?.[1];
const entryCss = /<link[^>]+href="\/?(assets\/[^"]+\.css)"/.exec(html)?.[1];
if (!entry) {
  console.error('check-bundle: no entry script in packages/web/dist/index.html');
  process.exit(1);
}

/** Strings only each lazy feature's code contains, and where it may be imported from. */
const FEATURES = [
  {
    name: 'archive',
    markers: ['SHA256SUMS', 'renderToStaticMarkup'],
    via: 'the dynamic import in ArchiveDialog',
  },
  {
    name: 'kiosk',
    markers: ['Loading the kiosk', 'Let screens pair as kiosks', 'retro-floor'],
    css: ['.retro-floor', '.kiosk-head'],
    via: 'the lazy imports in App.tsx',
  },
  {
    name: 'replay',
    // log1p: core's replay schedule. Start-up code importing anything from core's replay module
    // drags the whole module into the main bundle.
    markers: ['Attack replay · ', 'replay-caption', 'Math.log1p'],
    css: ['.replay-caption'],
    via: 'the lazy import in GraphView.tsx',
  },
];

const read = (f) => readFileSync(join(dist, f), 'utf8');
const main = read(entry);
const mainCss = entryCss ? read(entryCss) : '';
const chunks = readdirSync(join(dist, 'assets'))
  .filter((f) => f.endsWith('.js') && `assets/${f}` !== entry)
  .map((f) => `assets/${f}`);
const kb = (f) => (readFileSync(join(dist, f)).length / 1024).toFixed(0);

let failed = false;
const report = [];
for (const f of FEATURES) {
  const leaked = f.markers.filter((m) => main.includes(m));
  const leakedCss = (f.css ?? []).filter((m) => mainCss.includes(m));
  const lazy = chunks.find((c) => read(c).includes(f.markers[0]));
  if (leaked.length || leakedCss.length) {
    console.error(
      `check-bundle: the main bundle contains ${f.name} code: ${[...leaked, ...leakedCss].join(', ')}`,
    );
    console.error(`Import the ${f.name} code only through ${f.via}.`);
    failed = true;
  }
  if (!lazy) {
    console.error(`check-bundle: no separate chunk holds the ${f.name} code`);
    failed = true;
  } else report.push(`${f.name} chunk ${lazy} ${kb(lazy)} KB`);
}
if (failed) process.exit(1);
console.log(`check-bundle: ok. Main bundle ${kb(entry)} KB; ${report.join('; ')}.`);
