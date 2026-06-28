# M0 — Data Validation Gate

**Project:** `sjnb-property-explorer` — Saint John, NB property assessment & sales explorer
**Date:** 2026-06-27
**Author:** Claude Code (investigation), pending sign-off
**Status:** ✅ Gate passed — full vision is achievable from open data. Awaiting sign-off to start M1.

---

## TL;DR / Recommendation

**The full vision — search, parcel map, assessment values, *and* sale prices, including neighbourhood
sales — is achievable entirely from open data, client-side, with no backend and no PAOL scraping.**
A single Socrata dataset, **`r46k-5j2j` (Property Assessment Map)**, carries parcel geometry *plus*
assessed value, civic address, property use, tax levy, **and the most-recent sale price + sale date**
for every parcel — already served in **WGS84 (EPSG:4326)**, so MapLibre can consume it directly. For
Saint John that is **26,087 parcels, 14,538 of them (56%) with a recorded sale** spanning
**2009 → May 2026**.

Two honest limitations, neither fatal:

1. **Assessment history** in the open data is **current year (2026) only** — not the 4 prior years PAOL
   shows. (PAOL remains the source for history; we link out or snapshot forward — see Decisions.)
2. **Sales = the single most-recent transaction per parcel** (the table is one row per PAN), not a full
   multi-sale history. The headline "recent sale price" and "neighbourhood sales" features are fully
   covered; deep per-property sale history is not.

The fear in the build prompt — that sales would be PAOL-only and require reverse-engineering an ArcGIS
service under uncertain terms — **does not materialise.** Sales are in the open licensed dataset
(path **(a)** in the brief). We do not need to touch PAOL's backend at all.

---

## 1. Datasets — what's actually queryable

| Dataset | Socrata ID | Type | Queryable via SODA? | Role for us |
|---|---|---|---|---|
| **Property Assessment Map** | `r46k-5j2j` | `dataset` / tabular, `newBackend: true` | **Yes** — rows + geometry + aggregation | **Primary source. Does ~everything.** |
| Property Assessment **Data** | `yqr9-tpe4` | `href` (catalog link), `columns: []` | **No** — resource endpoint returns `403 "no row or column access to non-tabular tables"` | Bulk TSV only: `geonb.snb.ca/downloads/evan/geonb_evan_tsv.zip`. Optional enrichment / fallback. |
| Digital Property Maps | `m2ni-fwqf` | `href` (catalog link), `columns: []` | **No** (same 403) | PID-keyed parcel fabric. Bulk download / ArcGIS `GeoNB_SNB_Parcels/MapServer`. Only needed if we add **PID**. |
| **PAOL** (Property Assessment Online) | — | ArcGIS-backed web viewer | N/A (not needed) | Source for **multi-year assessment history** & full per-property sale history. Link-out only; no scraping. |

**Verified:** `GET https://gnb.socrata.com/resource/r46k-5j2j.json?$limit=3` → HTTP 200 with full rows.
`GET .../yqr9-tpe4.json` and `.../m2ni-fwqf.json` → HTTP 403 (non-tabular hrefs). Their `api/views`
metadata loads, but `columns` is empty and the asset is an external download pointer.

### 1a. `r46k-5j2j` field reference (the dataset we build on)

Province-wide: **484,537 rows. `pan` cardinality = 484,537 → exactly one row per parcel (PAN).**
Refreshed ~June 2026 (`assess_yr` = 2026; latest `trans_date` = 2026-05-29).

| # | Field | Type | Role | Sample (real SJ parcel) |
|---|---|---|---|---|
| 1 | `the_geom` | `multipolygon` | **Parcel boundary, WGS84 lon/lat** | `MultiPolygon … [-65.936, 45.306]` |
| 2 | `pan` | text | **Property Account Number — primary key** (zero-padded 8-digit) | `01268122` |
| 3 | `pan_int` | number | PAN as integer (handy for joins/search) | `1268122` |
| 4 | `location` | text | **Civic address** (2 nulls province-wide) | `23 SUSAN DRIVE` |
| 5 | `descript` | text | **Property description / use** | `MINI-HOME` (also `RESIDENCE & LOT`, `VACANT LOT`, …) |
| 6 | `ta_code` | text | Taxing authority code | `450` |
| 7 | `ta_desc` | text | **Taxing authority / municipality** — our Saint John filter | `Saint John` |
| 8 | `assess_yr` | text | Assessment year (**all `2026`** — no history here) | `2026` |
| 9 | `assess_val` | number ($) | **Assessed value** (0 nulls) | `81000` |
| 10 | `trans_date` | `calendar_date` | **Most-recent sale date** (217,012 non-null / 484,537) | `2026-04-28` |
| 11 | `sale_val` | number ($) | **Most-recent sale price** (`0` = no sale on record) | `180000` |
| 12 | `tax_levy` | number ($) | **Annual tax levy** (0 nulls; 8,085 are `0.0`) | `584.45` |
| 13 | `tax_levy_p` | text | **Empty — 0 non-null province-wide. Ignore.** | — |
| 14 | `shape_leng` | number | Parcel perimeter (source-projection metres) — not needed | `40.0` |
| 15 | `shape_area` | number | Parcel area (source-projection m²) — not needed | `100.0` |

**Mapping to the brief's requested fields:** assessed value → `assess_val` ✅ · PAN → `pan` ✅ ·
civic address → `location` ✅ · property type/use → `descript` ✅ · tax levy → `tax_levy` ✅ ·
**PID → not present** (lives in `m2ni-fwqf`; deferred — see §6).

---

## 2. Saint John filter

**Filter:** `$where=ta_desc='Saint John'` → **26,087 parcels** (live count, confirmed).

There is **no single "Saint John County" taxing authority** — `ta_desc` is the post-2023-reform local
government / taxing authority, which does not map to the historical county. So the scope choice is:

| Scope | Filter | Parcels |
|---|---|---|
| **City of Saint John** (recommended) | `ta_desc = 'Saint John'` | **26,087** |
| "Greater Saint John" region (optional) | union of `Saint John`, `Quispamsis`, `Rothesay`, `Grand Bay-Westfield`, `Hampton`, `Fundy-St. Martins` | ~51,841 |

Recommendation: **City of Saint John only** — clean, well-defined, matches the app's stated audience
("a resident of Saint John"). Greater-SJ can be a later toggle; its definition is fuzzier and roughly
doubles payload.

---

## 3. Geometry & CRS

- `the_geom` is **`multipolygon`**, served by Socrata as **GeoJSON geometry in WGS84 / EPSG:4326**
  (decimal degrees). Confirmed from a live SJ row: `[-65.936…, 45.306…]` — correct Saint John location.
  **No reprojection needed.** GeoNB's native EPSG:2953 (NB Stereographic Double) is *not* what the API
  returns — the silent-bug risk flagged in the brief is avoided.
- MapLibre can render these directly as a GeoJSON source (or we serve them through a tiny tiling/lazy
  layer — see §6).
- Backing Esri service (alternative/fallback, same data): `https://geonb.snb.ca/arcgis/rest/services/GeoNB_SNB_Pan/MapServer`.

**Payload size:** 500 SJ parcels with geometry = **261,978 bytes** → all 26,087 ≈ **~13.7 MB raw**
(~3–4 MB gzipped over the wire, which Socrata does). Loadable in one shot but better lazy-loaded by
viewport or pre-tiled. Architecture note, not a blocker (§6).

---

## 4. SALES — the critical question (resolved: path **(a)**)

**Sale price and sale date are fields in the open, licensed `r46k-5j2j` dataset** — `sale_val` and
`trans_date`. No PAOL dependency.

Saint John specifics (live aggregate query, `ta_desc='Saint John'`):

| Metric | Value |
|---|---|
| Parcels | 26,087 |
| **With a recorded sale** (`trans_date` not null) | **14,538 (55.7%)** |
| Sale date range | **2009-01-02 → 2026-05-29** |
| Sales since 2024-01-01 | 3,109 |
| Mean assessed value | $394,691 |
| Max assessed value | $292,495,800 |
| Max sale value | $127,800,000 |

- The **2009 floor exactly matches PAOL's documented "sales after 2009-01-01"** — strong evidence this
  is the same sales feed, just surfaced in bulk. **Surface this 2009 limit in the UI.**
- **Neighbourhood sales** (feature #4) need **no PAOL**: every nearby parcel carries its own most-recent
  sale, so a spatial query ("parcels within N m of this one having `sale_val > 0`") reproduces PAOL's
  neighbourhood-sales view from the same dataset.
- **Honesty constraints to honour in the UI:** label every price with its `trans_date`; show the data
  vintage (assessments + sales refresh monthly, no Dec/Jan/Feb per the brief); make clear `sale_val=0`
  / null `trans_date` means *no sale on record since 2009*, not "never sold."

**What PAOL still uniquely has (and we don't get in bulk):** (i) 4 years of assessment history;
(ii) full per-property sale history (multiple sales). Both are out of scope for open-data v1 — link out
to PAOL rather than fake them.

---

## 5. Licence & attribution

- **Licence:** Open Government Licence – New Brunswick (`licenseId: "NBOGL"`,
  `license.name: "New Brunswick Open Government Licence"` on every dataset).
- **Required attribution string (verbatim):**
  > **"Contains information licensed under the Open Government Licence – New Brunswick."**
- **Licence URL:** https://www.snb.ca/e/2000/data-E.html
- **Source / provider:** Service New Brunswick (SNB) / GeoNB.
- **PAOL terms:** not engaged — we only link to PAOL, we do not query its backend, so no separate terms
  apply to our data use. (If that ever changes, revisit before shipping.)
- Show the attribution in the app footer and the README. Note per-source vintage (assessments monthly;
  sales monthly via the same feed).

---

## 6. Architecture implications

- **No backend required for v1.** Assessments + sales + geometry are all directly queryable client-side
  from `gnb.socrata.com`. (A Cloudflare Worker would only be warranted later for response caching, an
  app-token proxy, or building an assessment-history time series via monthly snapshots — none needed now.)
- **App token:** optional, reduces throttling. Goes in Pages env / Worker secret, **never** the repo.
  Unauthenticated requests worked fine for all probes here.
- **Geometry delivery:** prefer lazy-load by map viewport (`$where` bbox via `within_box`/`intersects`)
  or a pre-built tile/GeoJSON bundle in `dist/`, over a single ~14 MB fetch.
- **PID:** absent from `r46k-5j2j`. If PID search/display is required, join to `m2ni-fwqf`
  (`GeoNB_SNB_Parcels/MapServer`) — adds a data source and a join. **Recommend deferring; use PAN as the
  key for v1** (PAN is unique and present on every row).
- **Assessment history:** open data is 2026-only. Options (Decision 3): link out to PAOL; or start
  monthly `dist/` snapshots now to build a forward-looking history; or drop the "4 years" claim.

---

## 7. Reproducible endpoints (evidence)

```
# Field metadata (works for all; columns:[] for the href datasets)
GET https://gnb.socrata.com/api/views/r46k-5j2j.json

# Rows + geometry (200)            | href datasets 403 "non-tabular"
GET https://gnb.socrata.com/resource/r46k-5j2j.json?$limit=3

# Province-wide count → 484537
GET .../r46k-5j2j.json?$select=count(1)

# Taxing authorities w/ counts (Saint John = 26087)
GET .../r46k-5j2j.json?$select=ta_code,ta_desc,count(1)%20as%20n&$group=ta_code,ta_desc&$order=n%20desc

# Saint John aggregate (parcels, sales, date range, value stats)
GET .../r46k-5j2j.json?$select=count(1)%20as%20n_parcels,count(trans_date)%20as%20n_with_sale,
        min(trans_date)%20as%20first_sale,max(trans_date)%20as%20last_sale&$where=ta_desc='Saint John'

# A real SJ parcel with geometry (WGS84 confirmation)
GET .../r46k-5j2j.json?$where=ta_desc='Saint John'%20AND%20sale_val>150000&$limit=1
```

---

## 8. Open decisions (for sign-off → M1)

1. **Geographic scope** — City of Saint John (`ta_desc='Saint John'`, 26,087) **[recommended]**, or
   Greater Saint John region (~51,841).
2. **Assessment history** — open data is 2026 only. **Link out to PAOL for history [recommended]** /
   start monthly snapshots to build history going forward / drop the "4 prior years" feature.
3. **Scaffold** — reuse the `permit-explorer` pattern (single-page app, Python `build.py` → `dist/`,
   `_headers` Pages routing, Node smoke tests, the `m0_validate.py` precedent) in a fresh repo
   **[recommended]**, or start clean. (Note: MapLibre is new here regardless — permit-explorer is not a
   map app — but its SODA-fetch shape, build, and routing fix transfer directly.)

*PID and a server-side cache are explicitly deferred out of v1 (see §6).*
