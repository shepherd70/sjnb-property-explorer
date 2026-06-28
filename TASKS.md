# sjnb-property-explorer — task tracker

Milestones build incrementally; each ends in a working, deployable site.

## M0 — Data-validation gate ✅ (signed off 2026-06-27)

- [x] Validate assessment fields, types, samples (`r46k-5j2j`, `yqr9-tpe4`, `m2ni-fwqf`)
- [x] Resolve the Saint John filter (`ta_desc`); confirm no "county" taxing authority
- [x] Confirm geometry is served WGS84/EPSG:4326 (no reprojection)
- [x] **Sales question** — confirmed `sale_val` + `trans_date` exist in the open dataset (path a)
- [x] Licence & attribution string (OGL – New Brunswick)
- [x] Findings written to `docs/data-validation.md`
- [x] Decisions: scope = **Greater Saint John**; history = **link out to PAOL**; scaffold = **reuse permit-explorer**

## M1 — Pages shell + MapLibre parcel map + live SODA loading ✅

- [x] Repo scaffold mirroring permit-explorer (build.py → dist/, `_headers`, CI, smoke, MIT)
- [x] `_headers` CSP for the GNB API, CARTO tiles, and the MapLibre blob worker
- [x] MapLibre map of Greater Saint John, assessed-value choropleth + legend
- [x] Typed-ish SODA client (`soqlQuery`/`viewportWhere`/`rowToFeature`) with viewport
      lazy-loading and a request-race guard
- [x] Click → detail popup (assessed value, last sale price + date, tax levy, PAN, PAOL link)
- [x] Data-vintage header (assessment year + latest recorded sale)
- [x] Offline harness (17 checks) + live smoke test (6 checks), both green
- [x] Verified in-browser under the production CSP (map, data, popup all render)

## M2 — Search + property detail panel

- [ ] Search by civic address, PAN, or PID (text matching; `$where` / `$q`)
- [ ] Fly-to + select a searched parcel
- [ ] Dedicated detail panel (replaces/augments the popup); graceful empty states
- [ ] (Optional) PID enrichment via `m2ni-fwqf` / ArcGIS parcels — deferred unless needed

## M3 — Sales integration + neighbourhood sales + filters

- [ ] "Recently sold" styling/toggle (parcels with `sale_val > 0`)
- [ ] Neighbourhood sales near a selected parcel (spatial query within `r46k-5j2j`)
- [ ] Filters: assessed-value range, property type (`descript`), "sold since" date
- [ ] Surface the 2009 sales floor in the filter UI

## M4 — Polish + deploy

- [ ] Loading / error / throttled states; "no sale on record" affordances
- [ ] Mobile layout
- [ ] Attribution footer review; README data-vintage notes
- [ ] Cloudflare Pages deploy; set real domain in `robots.txt` / `sitemap.xml`

## Backlog / open questions

- Optional app token (env var, never committed) if throttling appears.
- Should "Greater Saint John" be user-toggleable vs. City-only? (`REGION_TAS`.)
- Assessment history: revisit monthly snapshots if a forward-looking history is wanted.
