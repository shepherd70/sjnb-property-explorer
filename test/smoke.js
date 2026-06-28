// Live-API smoke test for the Saint John property explorer. Run: node test/smoke.js
//
// src/sjnb_explorer.html talks directly to the Province of New Brunswick
// open-data (Socrata) endpoint for dataset r46k-5j2j. The offline harness
// (test/harness.js) only asserts against canned data, so a schema, field,
// function, or endpoint change at GNB would break the live site SILENTLY. This
// test hits the REAL endpoint and verifies that every field and SoQL feature the
// explorer depends on still works.
//
// It is intentionally NOT part of `npm test` (which must stay deterministic and
// offline). It runs on a CI cron (.github/workflows/smoke.yml) and on demand via
// `npm run smoke`, and exits non-zero on any failure so the scheduled run
// notifies the repo owner.

'use strict';
const fs = require('fs'), path = require('path');

// --- tiny assertion framework (matches test/harness.js) ---
let failures = 0, passes = 0;
function check(name, cond, got) {
  if (cond) { passes++; console.log('  PASS', name); }
  else { failures++; console.error('  FAIL', name, got !== undefined ? ('-> got: ' + JSON.stringify(got)) : ''); }
}

// --- self-extract the contract from the explorer (drift-proof) ---
// We test exactly what the live page uses, read straight from its source.
const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'sjnb_explorer.html'), 'utf8');
const apiMatch = html.match(/const\s+API\s*=\s*'([^']+)'/);
const fieldsMatch = html.match(/const\s+fields\s*=\s*'([^']+)'/);
const regionMatch = html.match(/const\s+REGION_TAS\s*=\s*\[([^\]]*)\]/);
if (!apiMatch) { console.error('FAIL could not extract `const API` from src/sjnb_explorer.html'); process.exit(1); }
if (!fieldsMatch) { console.error('FAIL could not extract `const fields` from src/sjnb_explorer.html'); process.exit(1); }
if (!regionMatch) { console.error('FAIL could not extract `const REGION_TAS` from src/sjnb_explorer.html'); process.exit(1); }
const API = apiMatch[1];
const FIELDS = fieldsMatch[1].split(',').map(s => s.trim()).filter(Boolean);
const REGION_TAS = [...regionMatch[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
const REGION_CLAUSE = 'ta_desc in(' + REGION_TAS.map(t => `'${t.replace(/'/g, "''")}'`).join(',') + ')';
const UA = 'sjnb-property-explorer-smoke-test (+https://github.com/shepherd70/sjnb-property-explorer)';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// HTTP GET with timeout + retries on TRANSIENT failures only (network, 429, 5xx).
// A 4xx like 400 is definitive (e.g. a renamed column) and returned immediately.
async function httpGet(url, { timeoutMs = 20000, retries = 3 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ac.signal, headers: { Accept: 'application/json', 'User-Agent': UA } });
      clearTimeout(timer);
      const body = await res.text();
      if ((res.status === 429 || res.status >= 500) && attempt < retries) { await sleep(1000 * attempt); continue; }
      return { ok: res.ok, status: res.status, body };
    } catch (e) {
      clearTimeout(timer); lastErr = e;
      if (attempt < retries) { await sleep(1000 * attempt); continue; }
    }
  }
  throw new Error(`network error after ${retries} attempts: ${(lastErr && lastErr.message) || lastErr}`);
}

// Build a SoQL URL exactly like the app's soqlQuery(): each param keyed as $name.
function url(base, params) {
  const qs = Object.entries(params).map(([k, v]) => `${encodeURIComponent('$' + k)}=${encodeURIComponent(v)}`).join('&');
  return `${base}?${qs}`;
}
async function rows(params, base = API) {
  const { ok, status, body } = await httpGet(url(base, params));
  if (!ok) throw new Error(`HTTP ${status}: ${body.slice(0, 200)}`);
  let data; try { data = JSON.parse(body); } catch (e) { throw new Error('non-JSON response: ' + body.slice(0, 120)); }
  if (!Array.isArray(data)) throw new Error('expected JSON array, got: ' + body.slice(0, 120));
  return data;
}

// A small box over uptown Saint John — used for the geo-query checks.
const BOX = { N: 45.30, W: -66.10, S: 45.24, E: -66.00 };

const checks = [
  // 1. Every field the page selects still exists and is queryable. On failure we
  //    probe each field so the report names exactly which one(s) broke.
  { name: `all ${FIELDS.length} fields selectable`, fn: async () => {
    const { ok, status, body } = await httpGet(url(API, { select: FIELDS.join(','), limit: '1' }));
    if (ok) { const d = JSON.parse(body); check(`all ${FIELDS.length} fields selectable`, Array.isArray(d) && d.length >= 1, Array.isArray(d) ? d.length : body.slice(0, 120)); return; }
    const bad = [];
    for (const f of FIELDS) { const r = await httpGet(url(API, { select: f, limit: '1' })); if (!r.ok) bad.push(f); }
    check(`all ${FIELDS.length} fields selectable`, false, { status, unknownFields: bad, apiBody: body.slice(0, 160) });
  } },

  // 2. Dataset is intact (catches a catastrophic swap/truncation). Full set ~484K.
  { name: 'dataset row count plausible (>400k)', fn: async () => {
    const r = await rows({ select: 'count(1) as n' });
    const n = r[0] && +r[0].n;
    check('dataset row count plausible (>400k)', Number.isFinite(n) && n > 400000, n);
  } },

  // 3. The Greater Saint John region filter resolves to a plausible parcel count
  //    (~51,841). Confirms ta_desc + every TA name still match.
  { name: 'region filter count plausible (>40k)', fn: async () => {
    const r = await rows({ select: 'count(1) as n', where: REGION_CLAUSE });
    const n = r[0] && +r[0].n;
    check('region filter count plausible (>40k)', Number.isFinite(n) && n > 40000, { n, tas: REGION_TAS.length });
  } },

  // 4. within_box() geo-filter (the app's viewport loader) returns parcels.
  { name: 'within_box viewport query works', fn: async () => {
    const where = `within_box(the_geom, ${BOX.N}, ${BOX.W}, ${BOX.S}, ${BOX.E}) AND ${REGION_CLAUSE}`;
    const r = await rows({ select: 'pan,the_geom,assess_val', where, limit: '5' });
    const f = r[0];
    check('within_box viewport query works', r.length > 0 && f && f.the_geom && f.the_geom.type && f.pan, f && { pan: f.pan, geomType: f.the_geom && f.the_geom.type });
  } },

  // 5. Sale data is present and behaves as documented: trans_date is a date with
  //    a 2009 floor, sale_val a number. This is the feature the whole app hinges on.
  { name: 'sales present, dated, 2009 floor', fn: async () => {
    const r = await rows({ select: 'count(trans_date) as sold, min(trans_date) as first, max(trans_date) as last, max(sale_val) as maxv', where: REGION_CLAUSE });
    const o = r[0] || {};
    const sold = +o.sold, first = o.first || '', maxv = +o.maxv;
    check('sales present, dated, 2009 floor',
      Number.isFinite(sold) && sold > 10000 && first.startsWith('2009') && Number.isFinite(maxv) && maxv > 0,
      { sold, first, last: o.last, maxv });
  } },

  // 6. The exact query the app issues per viewport returns geometry-bearing rows.
  { name: 'full app viewport request shape', fn: async () => {
    const where = `within_box(the_geom, ${BOX.N}, ${BOX.W}, ${BOX.S}, ${BOX.E}) AND ${REGION_CLAUSE}`;
    const r = await rows({ select: FIELDS.join(','), where, limit: '50' });
    const f = r[0];
    check('full app viewport request shape', r.length > 0 && f && f.the_geom && 'assess_val' in f && 'sale_val' in f, f ? Object.keys(f) : r.length);
  } },
];

(async () => {
  console.log(`Live-API smoke test → ${API}`);
  console.log(`Region: ${REGION_TAS.join(', ')}`);
  console.log(`Verifying ${FIELDS.length} fields: ${FIELDS.join(', ')}\n`);
  for (const c of checks) {
    try { await c.fn(); }
    catch (e) { check(c.name, false, 'threw: ' + e.message); }
  }
  console.log(`\n${passes} passed, ${failures} failed.`);
  process.exit(failures ? 1 : 0);
})();
