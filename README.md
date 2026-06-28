# sjnb-property-explorer

A live, single-page map for exploring **property assessments and recent sale
prices** across the **Greater Saint John, New Brunswick** area — assessed value,
the most recent sale (price + date), and tax levy for tens of thousands of
parcels, queried from the Province of New Brunswick open-data API in your
browser. One self-contained static HTML file, no backend, served at the site
root.

**Deploy target:** Cloudflare Pages (project `sjnb-property-explorer`).

## Features

- **MapLibre parcel map** of the Greater Saint John region, shaded by assessed
  value (colour-blind-safe sequential ramp).
- **Live data, loaded by viewport** — parcels for the current map view are
  fetched on demand from the GNB Socrata API (with a request-race guard so rapid
  panning never paints stale data), so the page ships no bundled dataset.
- **Click a parcel** for its detail: current assessed value, **most recent sale
  price and date**, tax levy, PAN, municipality, and a link to PAOL for full
  assessment history.
- Honest data framing: every sale shows its **date**, the 2009 sales floor is
  surfaced in the header, and the assessment year + latest-sale vintage are shown.

Roadmap (incremental, each milestone deployable): **M2** address/PAN/PID search
+ a richer detail panel · **M3** neighbourhood-sales view and value/type/"sold
since" filters · **M4** mobile layout and loading/error polish. See
[`TASKS.md`](TASKS.md).

## Data sources & the M0 findings

All data is the Province of New Brunswick **Property Assessment Map**
(`r46k-5j2j`) on the GNB Socrata instance — one row per parcel (PAN) carrying
parcel geometry **plus** assessed value, civic address, property description,
the most-recent sale price + date, and tax levy. The detailed validation that
established this — field-by-field schema, Saint John counts, the sales question,
geometry/CRS, and licensing — is in
[`docs/data-validation.md`](docs/data-validation.md). The headline results:

| Question | Finding |
|---|---|
| Are sale prices in the open data? | **Yes.** `sale_val` + `trans_date` are fields on `r46k-5j2j` (sales recorded since 2009-01-01) — no PAOL scraping needed. |
| Geometry / CRS | `the_geom` is served as GeoJSON in **WGS84 (EPSG:4326)** — no reprojection from NB's native EPSG:2953. |
| Assessment history | Open data is **current year only**; multi-year history lives in PAOL (we link out). |
| Endpoint | `https://gnb.socrata.com/resource/r46k-5j2j.json` (SoQL: `$select`/`$where`/`$limit`; `within_box()` for the viewport). |

### Saint John filter logic

There is no single "Saint John County" taxing authority in the data, so scope is
defined by the **taxing authority** field (`ta_desc`). This app uses **"Greater
Saint John"** = the City plus its neighbouring municipalities (~51,841 parcels):

```
ta_desc in('Saint John','Quispamsis','Rothesay','Grand Bay-Westfield','Hampton','Fundy-St. Martins')
```

The set is defined once as `REGION_TAS` in `src/sjnb_explorer.html`; change it
there to widen or narrow the scope (the smoke test reads it from the source).

## Run / build

`src/sjnb_explorer.html` is a self-contained static file — open it directly in a
browser (needs internet for the live API, CARTO basemap tiles, and the MapLibre
CDN). To produce the deployable site:

```bash
npm run build      # python build.py  ->  dist/index.html (+ 404.html, _headers, sitemap, robots)
```

`build.py` is standard-library Python (no dependencies): it publishes the
explorer as `dist/index.html` so it serves at the site root, publishes
`src/404.html` as `dist/404.html` (Cloudflare Pages serves it with a 404 status
for unmatched paths, rather than falling back to the app), and copies the
Cloudflare [`_headers`](_headers), `sitemap.xml`, and `robots.txt` alongside them.

## Hosting

Deployed on **Cloudflare Pages**. The explorer is the site root (`index.html`);
there is no second page or second URL.

| Setting | Value |
|---|---|
| Build command | `python build.py` |
| Build output directory | `dist` |
| Framework preset | None |

`dist/` is committed, so the site serves correctly even if the build step is
skipped. [`_headers`](_headers) adds security headers and a Content-Security-Policy
scoped to the app's origins — the GNB Socrata API (`connect-src`), CARTO basemap
tiles (`img-src`), the MapLibre worker (`worker-src blob:`), and the jsDelivr CDN
(`script`/`style-src`); `build.py` copies it into `dist/`.

## Testing

```bash
npm test           # node test/harness.js   — offline, deterministic
npm run smoke      # node test/smoke.js      — live GNB API contract
```

- **`test/harness.js`** self-extracts the app's inline script and evaluates it
  *without a DOM*, then asserts the pure helpers (query building, row → GeoJSON,
  formatting). Deterministic and offline, so it's safe for CI — but it can't
  notice if NB changes the live dataset.
- **`test/smoke.js`** hits the real `r46k-5j2j` endpoint and verifies every field
  and SoQL feature the explorer depends on (field list, region filter,
  `within_box()`, the 2009 sales floor). It self-extracts the endpoint, field
  list, and region from `src/sjnb_explorer.html` so it can't drift from the app.

CI (`.github/workflows/ci.yml`) runs the build and the offline harness on every
push/PR; a scheduled workflow (`.github/workflows/smoke.yml`) runs the live smoke
test daily and emails on failure.

## Data & attribution

Property assessment and sale data is provided by **Service New Brunswick /
GeoNB** via the Province of New Brunswick open-data portal and is licensed under
the [Open Government Licence – New Brunswick](https://www.snb.ca/e/2000/data-E.html):

> Contains information licensed under the Open Government Licence – New Brunswick.

Basemap © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors
© [CARTO](https://carto.com/attributions). This is an independent project, not
affiliated with or endorsed by Service New Brunswick. For full per-property
assessment history, see [PAOL](https://paol-efel.snb.ca/).

## License

[MIT](LICENSE).

## Project layout

```
build.py                 publishes src/ pages as dist/index.html + dist/404.html (+ _headers, sitemap, robots)
src/sjnb_explorer.html   the explorer (self-contained HTML/CSS/JS; MapLibre GL JS via CDN)
src/404.html             styled "page not found" (self-contained; served with a 404 status)
dist/                    deployable output (index.html, 404.html, _headers, …); served at the site root
_headers                 Cloudflare security headers + CSP (Socrata API, CARTO tiles, MapLibre worker)
test/harness.js          offline, deterministic unit harness (self-extracts the app's pure helpers)
test/smoke.js            live-API smoke test against the GNB Socrata endpoint
docs/data-validation.md  M0 data-validation findings (the gate)
.github/workflows/       CI (build + offline harness) and the daily live-API smoke test
TASKS.md                 milestone tracker
```
