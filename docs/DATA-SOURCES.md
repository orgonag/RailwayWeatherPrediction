# Data sources and provenance

## Railway geometry

Natural Resources Canada, National Railway Network (NRWN), via the public [CANTRE pipeline](https://github.com/orgonag/cantre-research).

- Catalogue: https://open.canada.ca/data/en/dataset/ac26807e-a1e8-49fa-87bf-451175a859b8
- Build manifest: https://orgonag.github.io/cantre-research/data/manifest.json
- Local acquisition metadata: `data/sources/cantre-manifest.json`; snapshot SHA-256 also appears in `public/data/network.json`.
- Extraction: `scripts/build_network.py`; preserve each chain independently. No gap joins. Sample at approximately 32 km intervals and chain endpoints; short chains remain on the map without redundant weather samples.
- Only scoped chains with the historical CPR operator code are selected. This distinguishes the CPKC-context Tisdale from the separate CN Tisdale. Source codes do not establish current operator ownership.
- Mileposts: linear interpolation within supplied monotone intervals containing only published/TC anchors. Every adjacent pair is checked against geometry distance (15% tolerance plus a 0.01-mile posting-resolution allowance), including short spans that the upstream check omits. Inconsistent pairs are split and recorded in `data/sources/railway-assets.json`. No extrapolation. Missing endpoints remain uncalibrated. Values are calculated positions, not surveyed railway-posted asset mileages.
- Geometry uses published NAD83(CSRS), treated as WGS84 for this research display. NRWN features are mostly 2016 or earlier. Source retrieval in October 2026 does not establish geometry currency.
- Licence: https://open.canada.ca/en/open-government-licence-canada

**Contains information licensed under the Open Government Licence – Canada**

The static asset layer contains **1,256 crossing records, 59 bridges, one culvert, one station (Sutherland), and 1,090 calculated whole-mile references** from the pinned snapshot. Crossing records include public, private and unknown-access crossings; “public source” does not mean public access. There are no scoped physical markerpost anchors in this snapshot. Whole-mile references are calculated only within accepted calibration, and never assert that a physical post exists. Published asset mileages retain their own posted/Transport Canada/unverified labels separately from calculated mileages.

Public bridge, culvert and station records are incomplete. Sixty extracted structure feature records are not a count of all current physical assets, and a station feature is not a complete railway operating-point inventory. No private employer source is used. See [railway asset coverage and method](RAILWAY-ASSETS.md).

## Saskatchewan overview boundary

The overview outlines Saskatchewan using the [2026 Census generalized cartographic province and territory boundaries, layer 0](https://geo.statcan.gc.ca/geo_wa/rest/services/2026/Generalized_cartographic_boundary_files/MapServer/0). The [Saskatchewan GeoJSON query](https://geo.statcan.gc.ca/geo_wa/rest/services/2026/Generalized_cartographic_boundary_files/MapServer/0/query?where=PRUID%3D%2747%27&outFields=PRUID%2CPRNAME&returnGeometry=true&outSR=4326&geometryPrecision=5&f=geojson) selects province code 47 and requests WGS84 longitude and latitude rounded to five decimal places. On November 30, 2026, the service returned one polygon with one closed ring of 1,162 positions. The map bundles that feature in `src/map/saskatchewan-boundary.json` for display. The forecast and warning feeds retain their own coverage areas.

Adapted from Statistics Canada, 2026 Census Generalized Cartographic Boundary Files, geography as of January 1, 2026. This does not constitute an endorsement by Statistics Canada of this product. The dataset's [federal catalogue record](https://open.canada.ca/data/en/dataset/edf21f3a-33c2-4602-9694-d6e1361692a9) lists the [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada).

## Scope cross-checks

- Saskatchewan railway map, **April 2024**: https://publications.saskatchewan.ca/api/v1/products/82997/formats/95400/download
- Provincial geometry item (attribute vintage **2024_2025**): https://www.arcgis.com/home/item.html?id=1ee543a558bf4867b93966f95f7862fb
- TSB north-main-line description: https://bst-tsb.gc.ca/eng/rapports-reports/rail/2019/r19w0320/r19w0320.html
- Secondary subdivision tables, for context rather than current operating authority: https://justdavegray.ca/cpkc-hardisty-subdivision/ and corresponding subdivision pages listed in `research/north-line/coverage-inventory.csv`.

The provincial shapefile and secondary timetable pages are not bundled. Their own terms remain applicable. Railway diamonds are not assumed to be junctions.

## Weather

[Open-Meteo Forecast API](https://open-meteo.com/en/docs), https://api.open-meteo.com/v1/forecast

- Hourly total precipitation and **liquid rain + showers separately** (mm), temperature (°C), snow depth (m), snowfall (cm), wind/gusts (km/h), shallow modelled soil temperature/moisture.
- All requested times use GMT and are interpreted as UTC. The interface displays America/Regina (CST, UTC−6). Alberta locations also use this common display timezone; this is labelled explicitly.
- Current conditions are modelled, not measured rail-side observations. API grid coordinates may differ from requested track samples. No model issue time is provided in this acquisition; `fetchedAt` is retrieval time.
- The selected forecast hour drives map and dashboard values through +72h. Following24h accumulation windows use interval-ending labels t+1 through t+24; the interval before the selected time is excluded.
- Missing or incomplete 24-hour series do not become zero. Data older than six hours are flagged stale; three hours is the browser refresh threshold. These are display rules, not skill guarantees.
- Attribution and data licence: https://open-meteo.com/en/licence (CC BY 4.0). Free API access is for non-commercial use under https://open-meteo.com/en/terms . A commercial service needs the appropriate access arrangement.

## Observed station temperatures

The independent observed-temperature layer uses actual [ECCC SWOB station observations](https://eccc-msc.github.io/open-data/msc-data/obs_station/readme_obs_insitu_en/) within 75 km of the rail geometry. The initial import contains 35 station locations. Each value stays at its actual station coordinate and observation time; there is no spatial interpolation or town forecast substitution. No Lanigan observation station or community-station feed is asserted. The layer includes Watrous East at Watrous.

Three years of official daily temperature CSV exports are bundled as separate station downloads, preserving daily mean/minimum/maximum, dates, coordinates and flags. Daily history is not an exact-hour replay. See [observed temperature sources and limitations](OBSERVED-TEMPERATURES.md). Sources retain the [ECCC Data Server End-use Licence](https://eccc-msc.github.io/open-data/licence/readme_en/), named-provider attribution and acquisition provenance.

## Hydrometric observations

Environment and Climate Change Canada / Water Survey of Canada, [GeoMet hydrometric real-time](https://api.weather.gc.ca/collections/hydrometric-realtime).

- Coverage is now the57-station corridor catalogue in `public/data/gauges.json`:34 ECCC-provider records and23 WSA-provider records. Operator and observation provider are separate. The original stations are05MA011, Birch Creek near Elfros, and05KB003, Carrot River near Armley. See [water coverage and downloads](WATER-COVERAGE.md).
- Preserve observation time, level (m relative to the station's gauge datum) and discharge (m³/s). Levels at different gauges are not directly comparable.
- Native recent observations and compatible historical daily means feed the gauge chart. Historical source coverage, quality symbols and relocation limits are documented in GAUGE-HISTORY.md; no gauge warning threshold is inferred.
- A station can be active while its ECCC API query has no observations. WSA-operated stations also use the official public hydrograph JSON, with provisional status and actual timestamps preserved. A source gap remains unavailable; historical data are never relabelled as current.
- Licence: Open Government Licence – Canada.

For the historical crossing comparison, the frozen station extracts contain 2,952 hourly readings starting March 1, 2026 and 488 April–May daily reference records from 2020–2023. Each daily record retains its discharge qualifier. Birch uses the federal real-time archive and Armley uses WSA's provincial hydrograph. [Downloads, coverage and original source queries](../research/pilot/gauge-comparison-sources.md)

The section-inspection replay uses the public source editions and maps that established an affected area. It uses Statistics Canada census-subdivision boundaries to check rural-municipality overlap with the modelled drainage. A municipality-wide report carries that level of geographic precision. The source notes document original posts, reviewed matches, map editions and municipal overlap. [Geographic sources and review](../research/pilot/section-watch-sources.md) · [Machine-readable evidence ledger](../research/pilot/section-watch-evidence.json)

## Gauge basin polygons

ECCC National hydrometric network basin polygons, **June 2024**:

- Catalogue: https://open.canada.ca/data/en/dataset/0c121878-ac23-46f5-95df-eb9960753375
- Download: https://collaboration.cmc.ec.gc.ca/cmc/hydrometrics/www/HydrometricNetworkBasinPolygons/geojson/MDA_ADP_05.zip
- Birch gross basin: **1,137.33 km²**. Armley gross basin: **4,925.45 km²**.

The Armley bridge replay pairs the public railway inventory and Canada's National Hydro Network with HydroSHEDS v2 flow direction and accumulation from the July 2026 Americas release. Each mapped drainage area is traced to its own rail crossing. The downstream WSA station supplies hourly provisional discharge for April 28–May 7, 2026. Gauge height and the historical posting delay are unknown. The fixed replay also contains dated public Facebook posts, WSA bulletins and contemporaneous news. [Bridge geometry and source metadata](../public/data/armley-section-drainage.geojson) · [Original report links and publication times](../research/tisdale/replay-reports.json) · [WSA gauge](https://www.wsask.ca/hydrographs/05KB003-hrly.html)
- `public/data/basins.geojson` contains only those two original public polygon features, combined without altering geometry; licence OGL-Canada.

These are gross gauge drainage areas, not delineated catchments at the railway openings. A report inside a polygon is not proof of an active flow path to a particular crossing. No full-network watershed delineation has been completed. A separate regional layer now includes six WSA Saskatchewan major drainage basins and the unchanged AAFC2013 Saskatchewan River parent region covering the Alberta end; these regional features are not gauge catchments or verified railway-opening catchments. See [water coverage](WATER-COVERAGE.md) for source licences and geometry methods.

## Community observations and basemap

The Birch Creek / Elfros pilot reads four public feeds with `python scripts/refresh_social.py`. The same refresh now also searches dated public archives and, when authorized, X and Facebook Pages. [Birch social search](BIRCH-SOCIAL-SEARCH.md) describes the providers, review process and replay command. Manual field reports remain in browser storage until their owner exports them or explicitly submits an AI package.

| Source | Method | Coverage |
| --- | --- | --- |
| Regional Saskatchewan video | [YouTube channel Atom feed](https://www.youtube.com/feeds/videos.xml?channel_id=UCO0GCtNd8ZsjnFZqeg9IIyg), using the [documented channel feed](https://developers.google.com/youtube/data/guides/push_notifications) | Recent uploads from a Saskatchewan filming channel with [regional flood footage](https://www.youtube.com/watch?v=wVCroN-a14I). Recording date and eyewitness status require verification. |
| Saskatchewan community posts | [Public Bluesky custom feed](https://bsky.app/profile/did:plc:nqsjbxqhf3nzz2ghroidxniu/feed/aaadhplnwmsy4) using the [feed API](https://docs.bsky.app/docs/api/app-bsky-feed-get-feed) | A regional feed that includes Saskatchewan hashtags and community posts. The collector skips labelled posts, labelled authors and reposts. Membership of this feed does not establish a person's location. |
| WaterPortal | [Public Bluesky author feed](https://github.com/bluesky-social/bsky-docs/blob/main/docs/tutorials/viewing-feeds.mdx) for the [water-news account](https://bsky.app/profile/waterportal.bsky.social) | Canadian news relay. A post sharing a news item counts as a relay. |
| Saskatchewan Water Security Agency | [Publisher posts API](https://wsask.ca/wp-json/wp/v2/posts?per_page=10) and [RSS feed](https://wsask.ca/feed/) | Provincial public notices. Coverage depends on which locations the notices name. |

Each scan looks for a listed landmark and a water-hazard phrase in the same clause, within 130 characters. It ignores common explicit negations. A Saskatchewan or Elfros reference is required, except when a Saskatchewan community feed or provincial notice names a locally screened hamlet such as Wishart. Ambiguous creek names still need a regional reference. Search places come from the [Birch research](RESEARCH.md#birch-creek--elfros-wynyard). A matching item is labelled as a mention. Independent confirmation is needed for event location, event time and drainage connection. There is no automated upstream label. Other towns, unnamed roads, private groups and unmonitored accounts are outside coverage.

`public/data/local-reports.json` contains mentions published in the preceding seven days, original links, publication times, collector first-seen times and source health. The collector does not infer event time from publication time. It retains a previous first-seen time for an unchanged match. If an edit changes its identified place or hazard, the edited match starts at the new check. Items referencing the same canonical original share one report. Separate original posts can describe the same event, so the report count measures distinct sources of information, not incidents or independent witnesses.

A successful scan replaces that source's visible items. Removals, edited-out matches and items rolling off a publisher's feed can all cause a report to disappear. A failing source keeps its last eligible matches and its prior success timestamp. The display stops showing publications older than seven days. Source feeds are bounded: the current YouTube feed, three Bluesky pages at most, and the latest ten WSA notices. The WSA collector uses the publisher’s original UTC publication field. If the posts API is unavailable or returns invalid data, it can read the agency’s RSS feed. Access challenges, rate limits and certificate failures stop the request. Source status records the type of failure. Long collection gaps can miss posts between scans. Each check records the number of entries scanned. Only public links, place and hazard labels, and dates are retained. The collector does not republish post text, media or personal profiles.

Basemap: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), served by `tile.openstreetmap.org`. Tiles are requested by the visitor's browser; no bulk download, prefetch or offline cache is performed. See the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/); a larger production deployment should arrange a suitable tile service. The application does not redistribute a downloaded OSM database. The first CARTO test returned API-key-required watermark tiles and was replaced before release handoff.

## Map-first layer and history extensions

See [MAP-LAYER-DATA.md](MAP-LAYER-DATA.md) for ECCC RDPS, radar and CaLDAS WMS/WCS products, pinned times, actual basin sampling and browser refresh. See [GAUGE-HISTORY.md](GAUGE-HISTORY.md) for dated ECCC/HYDAT archives and station continuity. Browser point acquisition requests five calendar days, including precipitation type, showers, probability and wind direction.

## Official weather alerts

The [ECCC Weather Alerts collection](https://api.weather.gc.ca/collections/weather-alerts) provides watch, warning, advisory and statement polygons. The release stores a complete paginated corridor query in `warnings.json`. A visible browser checks the same region every 15 minutes and on return to the tab when due. The selection panel uses the latest published, effective revision for each area and hazard code at the current clock time. Ended or expired alerts drop out, and polygon holes are excluded. Click an alert to open its original GeoMet bulletin. Cached results retain their actual check time. An unsuccessful, overdue or incomplete feed cannot establish an all-clear.

## Government area forecasts

The [ECCC City Page Weather collection](https://api.weather.gc.ca/collections/citypageweather-realtime) supplies the original named community forecast, its issue time and official day and night periods. The scheduled release saves English descriptions and links for available corridor communities in `official-forecasts.json`. The closest city within 100 km is labelled with its distance. This independently issued forecast stays visible when a rail-grid forecast is missing or older than six hours. A community forecast older than 18 hours is labelled dated. If the bundle is unavailable, the public ECCC location link remains accessible.

## Nearby readings and rail taps

The daily map uses the published coordinates for temperature stations, water gauges and Environment Canada community forecasts. It draws active official weather warnings using their published polygons. Each marker or warning area opens a dated summary with the relevant units or official bulletin. A tap on the railway opens local context at the tapped location. Station temperature and water readings remain at their actual named stations. The panel uses straight-line proximity up to 75 km for a thermometer, 25 km for a gauge, and 40 km for a dated rail forecast sample. Rail taps use samples from the selected continuous chain. These are display search distances. They do not establish a flow path, an onsite measurement or a forecast at the crossing. Three consecutive 24-hour forecast windows start at the displayed forecast hour. Missing inputs remain unavailable.
