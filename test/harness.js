// Offline, deterministic harness for the Saint John property explorer.
// Run: node test/harness.js   (npm test)
//
// src/sjnb_explorer.html keeps its data logic in pure, side-effect-free helpers
// (query building, row -> GeoJSON, formatting). This harness self-extracts the
// page's inline <script> and evaluates it WITHOUT a DOM, so init()/MapLibre
// never run, and exercises those helpers against canned data. Because the
// contract is read straight from the app source, the tests can't silently drift.
//
// No network, no browser, no dependencies — safe for CI. Exits non-zero on any
// failed assertion. The live API is covered separately by test/smoke.js.

'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// --- tiny assertion framework ---
let failures = 0, passes = 0;
function check(name, cond, got) {
  if (cond) { passes++; console.log('  PASS', name); }
  else { failures++; console.error('  FAIL', name, got !== undefined ? ('-> got: ' + JSON.stringify(got)) : ''); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- self-extract the inline app script and evaluate it sandboxed ---
const htmlPath = path.join(__dirname, '..', 'src', 'sjnb_explorer.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const blocks = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
const inline = blocks.find(m => !/\bsrc\s*=/.test(m[1]) && /const\s+API\b/.test(m[2]));
if (!inline) { console.error('FAIL could not find the inline app <script> in sjnb_explorer.html'); process.exit(1); }

const sandbox = { module: { exports: {} }, console };
sandbox.exports = sandbox.module.exports;
vm.createContext(sandbox);
// No `document`/`fetch`/`maplibregl` in the sandbox: the DOMContentLoaded guard
// is skipped, so only the pure helpers get exported.
vm.runInContext(inline[2], sandbox, { filename: 'sjnb_explorer.html' });
const app = sandbox.module.exports;

// A canned SODA row, shaped exactly like a live r46k-5j2j response row.
const ROW = {
  the_geom: { type: 'MultiPolygon', coordinates: [[[[-66.0398, 45.2844], [-66.0397, 45.2844], [-66.0396, 45.2845], [-66.0398, 45.2844]]]] },
  pan: '01268122', pan_int: '1268122', location: '23 SUSAN DRIVE', descript: 'MINI-HOME',
  ta_desc: 'Saint John', assess_yr: '2026', assess_val: '81000',
  trans_date: '2026-04-28T00:00:00.000', sale_val: '180000', tax_levy: '584.45'
};

const checks = [
  // 1. Endpoint + field contract are present and sane.
  ['API points at the r46k-5j2j resource', app.API === 'https://gnb.socrata.com/resource/r46k-5j2j.json', app.API],
  ['fields include geometry + the headline columns',
    ['the_geom', 'pan', 'location', 'assess_val', 'sale_val', 'trans_date', 'tax_levy', 'ta_desc']
      .every(f => app.fields.split(',').includes(f)), app.fields],
  ['region is the 6 Greater Saint John taxing authorities',
    Array.isArray(app.REGION_TAS) && app.REGION_TAS.length === 6 && app.REGION_TAS.includes('Saint John')
      && app.REGION_TAS.includes('Grand Bay-Westfield'), app.REGION_TAS],

  // 2. SoQL query string builder.
  ['soqlQuery encodes $-params', app.soqlQuery({ select: 'pan', limit: 5 }) === '%24select=pan&%24limit=5',
    app.soqlQuery({ select: 'pan', limit: 5 })],

  // 3. Region clause is a valid SoQL in(...) list with all six TAs quoted.
  ['regionClause lists every TA',
    app.regionClause() === "ta_desc in('Saint John','Quispamsis','Rothesay','Grand Bay-Westfield','Hampton','Fundy-St. Martins')",
    app.regionClause()],

  // 4. Viewport clause: within_box(geom, N, W, S, E) AND region. pad=0 -> exact.
  ['viewportWhere builds within_box + region',
    app.viewportWhere({ north: 45.3, south: 45.2, east: -66.0, west: -66.1 }, 0)
      === `within_box(the_geom, 45.3, -66.1, 45.2, -66) AND ${app.regionClause()}`,
    app.viewportWhere({ north: 45.3, south: 45.2, east: -66.0, west: -66.1 }, 0)],

  // 5. Row -> GeoJSON Feature, with numeric coercion and geometry passthrough.
  ['rowToFeature coerces numbers + keeps geometry', (() => {
    const f = app.rowToFeature(ROW);
    return f && f.type === 'Feature' && f.geometry.type === 'MultiPolygon'
      && f.properties.assess_val === 81000 && f.properties.sale_val === 180000
      && f.properties.tax_levy === 584.45 && f.properties.pan === '01268122'
      && f.properties.trans_date === '2026-04-28T00:00:00.000';
  })(), app.rowToFeature(ROW).properties],
  ['rowToFeature drops rows without geometry', app.rowToFeature({ pan: 'x' }) === null],
  ['rowsToGeoJSON filters geometry-less rows',
    eq(app.rowsToGeoJSON([ROW, { pan: 'x' }]).features.length, 1), app.rowsToGeoJSON([ROW, { pan: 'x' }]).features.length],

  // 6. Formatters (locale-robust assertions).
  ['fmtMoney groups + prefixes $', (() => {
    const s = app.fmtMoney(81000); return s[0] === '$' && s.replace(/[^0-9]/g, '') === '81000';
  })(), app.fmtMoney(81000)],
  ['fmtMoney rounds cents', app.fmtMoney(584.45).replace(/[^0-9]/g, '') === '584', app.fmtMoney(584.45)],
  ['fmtMoney(null) is em-dash', app.fmtMoney(null) === '—'],
  ['fmtDate yields a year string', /2026/.test(app.fmtDate('2026-04-28T00:00:00.000') || ''), app.fmtDate('2026-04-28T00:00:00.000')],
  ['fmtDate(null) is null', app.fmtDate(null) === null],
  ['esc neutralizes HTML', !/[<>]/.test(app.esc('<b>"&\'')), app.esc('<b>"&\'')],

  // 7. Sale line: priced when sold, honest message when not.
  ['saleLine shows price + date when sold',
    /2026/.test(app.saleLine({ sale_val: '180000', trans_date: '2026-04-28T00:00:00.000' }))
      && app.saleLine({ sale_val: '180000', trans_date: '2026-04-28T00:00:00.000' }).includes('$'),
    app.saleLine({ sale_val: '180000', trans_date: '2026-04-28T00:00:00.000' })],
  ['saleLine says "no sale" when unsold',
    app.saleLine({ sale_val: '0', trans_date: null }) === 'No sale on record since 2009',
    app.saleLine({ sale_val: '0', trans_date: null })],
];

console.log(`Offline harness → ${path.relative(process.cwd(), htmlPath)}\n`);
for (const [name, cond, got] of checks) check(name, cond, got);
console.log(`\n${passes} passed, ${failures} failed.`);
process.exit(failures ? 1 : 0);
