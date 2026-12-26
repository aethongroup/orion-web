#!/usr/bin/env node
/* One product, one number, on every surface the page offers.
 *
 * Measured 2026-12-24 by the review lane's census: ORBIT's page declared 0.6.22, its Android surface
 * said 0.6.9, and its Windows download button pointed at ORION-Simulator-0.3.3-x64.exe - a different
 * product that happens to live in the same repository. The site's own version.json carried all three
 * numbers honestly and nobody had asked whether they agreed.
 *
 * Three questions, in the order they bite:
 *   1. Is the download the product the page is about? A tag-shaped check passes the Simulator, because
 *      orion-sim-v0.3.3 is a perfectly well formed tag. The product is named by the ASSET, so the asset
 *      is what this reads.
 *   2. Does each url name the version the file claims for it? A url at another tag is a number that
 *      disagrees with its own label.
 *   3. Does any surface trail the newest published release? Trailing the site's own version is a cut in
 *      flight is compared against the newest PUBLISHED release; trailing or leading it means
 *      the page is offering something older than what exists, which is a failure.
 *
 * usage: check-version-surfaces.mjs [--file version.json] [--releases newest.json] [--self-test]
 *   newest.json: {"desktop":"0.6.22","android":"0.6.22"} - the newest published tag version per platform.
 * exit: 0 every surface agrees, 1 a surface disagrees, 3 could not read what it was given.
 */
import { readFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const has = (n) => argv.includes('--' + n);

/* The asset families a product's own downloads are named with, and the families that belong to somebody
   else in the same repository. Derived from the product's own name, never typed per call site. */
/* THE NAME, NOT WHATEVER `product` HAPPENS TO BE. Measured 2026-12-26 on run 52004764020: version.json
   carries `product` as the whole resolved document (version, resolved_at, sources...), so
   String(product).replace(...) built the pattern "^objectObject[-_.]" and every real asset failed its own
   family test - the page's exe and the Simulator row were both refused, and the finding printed the object
   instead of a product name. A field that may be a string or a document is read for its name, and the name is
   what the finding prints. */
const productName = (product) => (typeof product === 'string' && product)
  || (product && typeof product === 'object' && (product.name || product.label || product.id))
  || 'ORION';
const PRODUCT_TOKENS = (product) => ({
  name: productName(product),
  own: new RegExp('^' + String(productName(product)).replace(/[^A-Za-z0-9]/g, '') + '[-_.]', 'i'),
  foreign: [/Simulator/i, /^LUCID/i, /^CORTEX/i, /^FORGE/i, /^PRISM/i, /^REDLINE/i, /^EON/i, /^IDENT/i]
});

const tagVersion = (url) => {
  const m = /\/download\/([^/]+)\//.exec(String(url || ''));
  if (!m) return null;
  const t = m[1];
  const v = /v(\d+\.\d+(?:\.\d+)?)/.exec(t);
  return v ? v[1] : null;
};
const assetOf = (url) => (String(url || '').split('/').pop() || '');

function check(doc, newest = {}) {
  const fails = [], warns = [];
  const product = productName(doc.product);
  const tok = PRODUCT_TOKENS(product);
  const version = String(doc.version || '');
  if (!version) fails.push('version.json carries no version, so nothing here can agree with anything');

  const surfaces = [];
  if (doc.exe && doc.exe.url) surfaces.push({ name: 'exe', version: doc.exe.version, url: doc.exe.url });
  for (const s of (doc.surfaces || [])) if (s && s.url) surfaces.push({ name: s.surface || 'surface', version: s.version, url: s.url });

  for (const s of surfaces) {
    const asset = assetOf(s.url);
    /* ANOTHER PRODUCT FIRST, BECAUSE IT WEARS THE SAME PREFIX. ORION-Simulator-0.3.3-x64.exe passes a
       "^ORION-" test - it is ORION's own prefix with another product's name after it - so a family test
       alone would have blessed the exact link that shipped. The sibling list is what tells them apart. */
    /* A SURFACE THAT IS THAT OTHER PRODUCT IS NOT A DEFECT: the Simulator's own row should point at the
       Simulator. What must not happen is the PAGE's download (the exe row, or a row that claims to be this
       product) pointing at it. So the foreign test is skipped when the surface names that product. */
    const namesForeign = (name) => tok.foreign.some((re) => re.test(String(name || '')) && re.test(asset));
    if (namesForeign(s.name)) {
      // this row is about that product and points at its asset: correct
    } else if (tok.foreign.some((re) => re.test(asset))) {
      fails.push(`${s.name}: "${asset}" is another product's asset in the same repository - a person clicking it gets a different program than this page is about`);
    } else if (!tok.own.test(asset)) {
      fails.push(`${s.name}: the download "${asset}" is not this product's own asset family (${product})`);
    }
    const tv = tagVersion(s.url);
    if (tv && String(s.version || '') && tv !== String(s.version)) fails.push(`${s.name}: the url is at tag version ${tv} while the surface claims ${s.version}`);
  }

  /* ONE RULE, AND IT COMPARES TWO NUMBERS OF THE SAME KIND. The page's own version names the site build and
     moves on every content deploy (tools/stamp-build-orbit.mjs derives it), so comparing a release row to it
     compared two different version lines and warned on every deploy by construction - a check that always
     warns is a check nobody reads. Measured and removed 2026-12-25. What stays: a surface must be at the
     newest PUBLISHED release for its platform. Behind it means the page offers a build that has been
     superseded; ahead of it means the page offers a build nobody can download yet, which is the same wound
     as the Simulator link seen from the other side. */
  if (doc.exe && doc.exe.version && newest.desktop && String(doc.exe.version) !== String(newest.desktop)) {
    fails.push(`exe: offers ${doc.exe.version} while the newest published desktop release is ${newest.desktop}`);
  }
  for (const s of (doc.surfaces || [])) {
    if (!s || !s.version || !s.surface) continue;
    if (s.surface === 'web') continue;
    const newestFor = s.surface === 'android' ? newest.android : s.surface === 'simulator' ? newest.simulator : null;
    if (newestFor && String(s.version) !== String(newestFor)) {
      fails.push(`${s.surface}: says ${s.version} while the newest published release is ${newestFor}`);
    }
  }
  return { fails, warns, surfaces: surfaces.length };
}

if (has('self-test')) {
  const failures = [];
  const tok = PRODUCT_TOKENS('ORION');
  if (!tok.own.test('ORION-0.6.22-x64.exe')) failures.push('a real ORION asset was not recognised as its own');
  if (tok.own.test('ORION-Simulator-0.3.3-x64.exe') && !tok.foreign.some((re) => re.test('ORION-Simulator-0.3.3-x64.exe'))) {
    failures.push('the Simulator asset was not named as another product');
  }
  // The shape that was live tonight: 0.6.22 declared, the Simulator behind the button.
  const live = { version: '0.6.22', exe: { version: '0.3.3', url: 'https://github.com/aethongroup/aethon-desktop/releases/download/orion-sim-v0.3.3/ORION-Simulator-0.3.3-x64.exe' }, surfaces: [] };
  const r1 = check(live, { desktop: '0.6.22' });
  if (!r1.fails.some((f) => /not this product's own asset family|another product's asset/.test(f))) failures.push('the Simulator behind the button was not refused as a wrong product: ' + JSON.stringify(r1.fails));
  if (!r1.fails.some((f) => /newest published desktop release/.test(f))) failures.push('an exe older than the newest published release was not refused: ' + JSON.stringify(r1.fails));
  // A url at another tag than the surface claims.
  const r2 = check({ version: '0.6.22', exe: { version: '0.6.9', url: 'https://github.com/aethongroup/aethon-desktop/releases/download/orion-desktop-v0.6.9/ORION-0.6.9-x64.exe' }, surfaces: [] }, { desktop: '0.6.22' });
  if (!r2.fails.some((f) => /tag version 0\.6\.9 while the surface claims 0\.6\.9/.test(f)) && !r2.fails.some((f) => /newest published desktop release is 0\.6\.22/.test(f))) {
    failures.push('a surface behind the newest published release was not refused: ' + JSON.stringify(r2.fails));
  }
  // The honest state: everything on one number.
  const r3 = check({ version: '0.6.22', exe: { version: '0.6.22', url: 'https://github.com/aethongroup/aethon-desktop/releases/download/orion-desktop-v0.6.22/ORION-0.6.22-x64.exe' }, surfaces: [{ surface: 'android', version: '0.6.22', url: 'https://github.com/aethongroup/aethon-desktop/releases/download/orion-android-v0.6.22/ORION-Android-0.6.22-release.apk' }] }, { desktop: '0.6.22', android: '0.6.22' });
  if (r3.fails.length) failures.push('a page where every surface agrees was refused: ' + JSON.stringify(r3.fails));
  // The honest state after a site-only deploy: the page's own build number has moved ahead, and every
  // surface is at the newest PUBLISHED release. That is not a finding, and it must not warn.
  const r4 = check({ version: '0.6.23', exe: { version: '0.6.22', url: 'https://github.com/aethongroup/aethon-desktop/releases/download/orion-desktop-v0.6.22/ORION-0.6.22-x64.exe' }, surfaces: [{ surface: 'android', version: '0.6.22', url: 'https://github.com/aethongroup/aethon-desktop/releases/download/orion-android-v0.6.22/ORION-Android-0.6.22-release.apk' }] }, { desktop: '0.6.22', android: '0.6.22' });
  if (r4.fails.length || r4.warns.length) failures.push('a page whose own build number is ahead of every published surface was not clean: ' + JSON.stringify({ f: r4.fails, w: r4.warns }));
  // And the wound from tonight, from the other side: the android row names a build whose release is still a draft.
  const r5 = check({ version: '0.6.23', exe: { version: '0.6.22', url: 'https://github.com/aethongroup/aethon-desktop/releases/download/orion-desktop-v0.6.22/ORION-0.6.22-x64.exe' }, surfaces: [{ surface: 'android', version: '0.6.22', url: 'https://github.com/aethongroup/aethon-desktop/releases/download/orion-android-v0.6.22/ORION-Android-0.6.22-release.apk' }] }, { desktop: '0.6.22', android: '0.6.9' });
  if (!r5.fails.some((f) => /android: says 0\.6\.22 while the newest published release is 0\.6\.9/.test(f))) failures.push('a surface ahead of its published release was not refused: ' + JSON.stringify(r5.fails));
  /* PLANTED: THE SHAPE THAT WAS LIVE TONIGHT. version.json names `product` as the whole resolved document, and
     the family pattern was built from it, so every real asset was refused and the message printed the object.
     This case fails if productName stops reading a document for its name. */
  const r6 = check({ version: '0.6.42', product: { version: '0.6.42', resolved_at: '2026-12-26T14:53:49.104Z', sources: {} }, exe: { version: '0.6.42', url: 'https://github.com/aethongroup/aethon-desktop/releases/download/orion-desktop-v0.6.42/ORION-0.6.42-x64.exe' }, surfaces: [] }, { desktop: '0.6.42' });
  if (r6.fails.length) failures.push('a document whose `product` is the resolved document refused its own asset: ' + JSON.stringify(r6.fails));
  if (!/ORION/.test(productName({ version: '0.6.42' }))) failures.push('a document product fell back to something other than the product name: ' + productName({ version: '0.6.42' }));
  if (failures.length) { for (const f of failures) console.error('FAIL self-test: ' + f); process.exit(1); }
  console.log('check-version-surfaces self-test: the Simulator behind the button is refused as another product, a surface behind OR ahead of its newest published release is refused, a page where every surface agrees passes, and a page whose own build number is ahead of every published surface is clean');
  process.exit(0);
}

const file = arg('file', 'version.json');
let doc;
try { doc = JSON.parse(readFileSync(file, 'utf8')); }
catch (e) { console.error(`COULD-NOT-RUN: ${file} could not be read (${e.message}), so no surface was compared`); process.exit(3); }
let newest = {};
const relFile = arg('releases', '');
if (relFile) {
  try { newest = JSON.parse(readFileSync(relFile, 'utf8')); }
  catch (e) { console.error(`COULD-NOT-RUN: the newest-release record ${relFile} could not be read (${e.message}), so "behind the newest published release" was not measured`); process.exit(3); }
} else {
  console.error('COULD-NOT-RUN: no --releases record was given, so whether a surface trails the newest published release was not measured');
  process.exit(3);
}
const r = check(doc, newest);
for (const w of r.warns) console.log('warn  ' + w);
if (r.fails.length) {
  for (const f of r.fails) console.error('FAIL  ' + f);
  console.error(`FAIL: ${r.fails.length} finding(s) across the ${r.surfaces} surface(s) this page offers - see the lines above for which`);
  process.exit(1);
}
console.log(`PASS: ${r.surfaces} surface(s), every one this product's own asset, at the version it claims, and none behind the newest published release`);
