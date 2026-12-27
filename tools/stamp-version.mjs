/**
 * Sets a tool's version and its "updated" time from this computer's clock, in both
 * places the version line reads: version.json and the data-site-version element in
 * index.html. Run it right before committing a release, from mesh-kit's folder:
 *   node tools/stamp-version.mjs ../BracketForge 0.4.3
 * The time is the real current UTC time, never rounded up, so a page can't claim
 * an update from the future.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, version] = process.argv.slice(2);
if (!dir || !/^\d+\.\d+\.\d+$/.test(version || '')) {
  console.error('usage: node tools/stamp-version.mjs <tool folder> <X.Y.Z>');
  process.exit(1);
}
const now = new Date();
now.setUTCSeconds(0, 0); // whole minutes, rounded down
const updated = now.toISOString().replace('.000Z', 'Z');

const page = join(dir, 'index.html');
let html = readFileSync(page, 'utf8');
const tag = /<span data-site-version([^>]*)><\/span>/;
const m = html.match(tag);
if (!m) { console.error(`No <span data-site-version ...></span> in ${page}`); process.exit(1); }
const name = (m[1].match(/data-name="([^"]*)"/) || [])[1] || '';
let attrs = m[1]
  .replace(/data-version="[^"]*"/, `data-version="${version}"`)
  .replace(/data-updated="[^"]*"/, `data-updated="${updated}"`);
html = html.replace(tag, `<span data-site-version${attrs}></span>`);
writeFileSync(page, html);
writeFileSync(join(dir, 'version.json'), JSON.stringify({ name, version, updated }) + '\n');
console.log(`${name} ${version}, updated ${updated}`);
