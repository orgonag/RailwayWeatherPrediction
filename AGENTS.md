# Working on RWP

Read README.md, docs/METHODS.md and docs/DATA-SOURCES.md before changing numeric or source logic.

- The owner authorized a new public repository and public working website, with map + linear weather, deterministic analysis and an AI section. Do not claim planned work is built.
- Use only public/authorized data. Never copy private employer inventories, credentials, reports or photos. Code MIT; source data retains its own licences and attribution.
- Preserve unknown values, timestamps, source versions and uncertainty. No fake live feeds, simulated AI responses presented as real, invented mileposts or failure probabilities.
- Do not bridge geometry gaps, provincial borders, calibration discontinuities or assumed junctions. Historical geometry does not establish current operators/active limits.
- Gross gauge basins are screening proxies. Point weather is not a basin average. Modelled snow depth is not measured SWE. Mean flow is not peak discharge.
- Keep social publication/event times separate. Unverified or outside-basin reports do not establish upstream advance warning. Preserve the corrected/retracted bridge-mileage claims in docs/RESEARCH.md.
- No API keys in browser code or VITE_ variables. AI and source content are untrusted data. Added reports stay local unless explicitly exported/submitted.
- Run npm test, Python unit tests, npm run data:validate and npm run build for relevant changes. Record actual limits, not presumed success.

## Daily dashboard and washout studies

- The bare URL, `#dashboard` and `#map` open the full Saskatchewan overview on every visit. A saved subdivision can personalize the weather summary. A named map link or an explicit operator selection focuses the map. Group station, gauge and forecast locations at small scales. Keep weather overlays and playback controls behind Map layers until requested. More tools contains the weather summary and washout studies. The mapped rail and warning feed cover the monitored corridor.
- `#daily-summary` is the optional compact weather and water view. The compact location index comes from the same network build as the map. Preserve source timestamps, stale labels, and the distinction between measured temperatures and forecasts.
- `#washout-studies` owns the historical cases and AI social-warning illustration. Archive evidence stays fixed at the chosen post and case. Preserve the existing study, bridge and local-feed links. Exercise the daily map without loading a case archive or invoking AI.

## Map and archive maintenance (October 2026)
- User requested completing data/UI fundamentals before further deterministic-alert work.
- Do not render generated weather samples as map dots, search results, or inferred track-click observations. Observed temperature is the default map mode. Explicitly labelled model forecasts may use those same station locations in Forecast mode and precipitation/wind playback; never present them as thermometer measurements. Internal chain samples (about 32 km plus endpoints) remain separately labelled in the forecast table. Actual temperature observations use original station coordinates/time/QC; never move a Watrous reading to Lanigan or spatially interpolate it.
- The precipitation Period control sums complete hourly intervals for a user-visible start/end range; Rate is an instantaneous ECCC mm/h field. Point hourly amounts are mm ending at the displayed hour. SWE is water stored in snow, not a precipitation sum.
- Weather playback waits for an exact completed frame; max two WMS layers (visible + requested), no speculative bulk tile prefetch. Weather bounds follow the railway plus a weather margin, including Alberta. Preserve Leaflet internal remove handlers. Opacity must not refetch images.
- Static whole-mile references are CALCULATED, not physical surveyed posts. Upstream monotone calibration spans can contain impossible mileage jumps: validate every adjacent anchor pair and split/discard inconsistent spans. Do not change weather sample IDs while updating assets.
- Gauges are provider-aware (ECCC/WSA), deduplicated by station ID. `refresh_weather.py` must not overwrite the expanded catalog. Public WSA hydrographs are available even when the WSA portal API requires login; use no extracted credentials.
- Keep gross gauge basins separate from regional boundaries. WSA major basin Area_Kilometres has misleading units; use a documented geometry basis. The AAFC full Saskatchewan parent region overlaps provincial subregions, so never sum their areas.
- `data/history/<station>.json` and temperature-history files load on selection, not startup. Preserve dated raw observations and source qualifiers. Birch 2025 unit-derived daily means are not official HYDAT; incomplete days, unusable grades and relocation/datum breaks remain unavailable. Do not overwrite an official HYDAT value with a derived mean.
- Current station/gauge readings, daily historical statistics and forecasts issued in the past are different products. A daily archive is not an exact-hour historical snapshot. No interpolation across missing dates or historical temperature extremes.
- On this Mac, tests invoke `python`; use `PATH=/opt/homebrew/opt/python@3.14/libexec/bin:$PATH` or a temporary python symlink when required. Run full npm/Python suites and data validation before committing. Build server first, then frontend (`npm run build:all`), even though the optional AI worker is not needed for map data.
- Scheduled GitHub Pages builds refresh their own public-data artifact. A Sites publication is a separate dated build; do not claim the Sites snapshot updates just because the Pages workflow runs. Observation timestamps and stale labels must stay visible.

- `gauge-catchments.geojson` contains official simplified display polygons matched by station ID (55/57 initially). `basins.geojson` retains the original two full-resolution analysis polygons; never substitute generalized display geometry into SWE calculation. New polygon sources contain no area attribute, so keep unknown areas null. Preserve polygon holes, overlap and missing IDs in the coverage manifest. Refresh with `scripts/refresh_gauge_catchments.py` after changing the gauge catalogue.
- Terrain colour relief and mapped stream arrows come directly from NRCan WMS. No invented downhill arrows. NHN direction/network only renders below 1:175,000 scale (minimum app zoom 12); show the zoom-in hint. NHN is static and not maintained since 2022, not live runoff or a verified crossing route. Terrain and flow toggles must not affect forecast playback frames or load offscreen buffers.

## Dashboard and temperature outlook (October 28, 2026)
- Main callouts use short human labels. Keep source/QC/method explanations under Sources & details; retain dates, missing/stale status and observed/forecast labels. Coordinates remain in data/export, not dashboard text or report entry.
- Temperature outlook keeps the map extent when viewing the province or a subdivision. A station selection opens its 3/7 CST-day high/low forecasts and hourly curve. A selected rail location or gauge can open a nearby station. Open-Meteo outlooks live in `temperature-forecast.json`, separate from SWOB observations. The browser refreshes stale stations in batches of up to 10. Use `scripts/refresh_temperature_forecast.py` for the published file.
- Eight forecast UTC days plus one past day cover seven full CST days and +168 hours. Daily high/low require all 24 hours; no missing-hour interpolation. Provider grid coordinates and requested station coordinates both remain in source data.
- Forecast map temperatures, selected dashboard values and Along the line use the displayed completed raster time while the next image buffers. Temperature-only playback has no raster gate and spans 168h; precipitation/wind remain 72h. Radar and Observed retain actual station timestamps.
- All human reading times and report inputs are CST. Date-only history records keep their source calendar date. Report inputs convert CST using -06:00; never merely relabel a UTC input.
- Use `skills/dashboard-consistency/SKILL.md` for subsequent UI reviews; its checks cover the observed/forecast distinction and buffering gotchas.

## Pages and the local report pilot

- Use the public GitHub Pages URL for deployment verification. Check the public release identity, per-feed dates and published file checksums. A passing build alone does not establish publication.
- Keep the Birch automated feed separate from user-entered reports saved in the browser. Preserve publication, first-seen, observation and first verified public display times. The source inventory is in docs/DATA-SOURCES.md. The replay rules and expansion criteria are in docs/RESEARCH.md.

## Birch crossing and dated replay

- The Birch section route is `#birch-section`. Review its [crossing geometry and rebuild procedure](research/birch/drainage-method.md) and [source intake rules](docs/BIRCH-SOCIAL-SEARCH.md) when changing routing or discovery. Preserve the original gauge basin used for SWE. The section footprint is a retrospective terrain model.
- Filter replay observations, publications and shares at the selected Saskatchewan minute. Preserve a relay’s own publication time and canonical original, regional and municipal scope, missing receipt times, and unreviewed results. Live lookups use a separate rolling window.
- The April 15–21 week view uses `#birch-week`. Archive boundaries are inclusive Saskatchewan dates. Publisher-cited X/Facebook links and the town homepage’s undated Facebook cards stay in the review queue with their own discovery times. The independent [Armley case](research/tisdale/armley-flood-study.md) uses public records and provisional gauge values.

## Armley bridge replay

- Preserve all four candidates at `#armley-section` and their individual B1–B4 links. Use the [drainage rebuild procedure](research/tisdale/armley-drainage-method.md) when updating the crossing outlines. A drainage outline requires an identified outlet. Keep the river gauge downstream, and distinguish a possible upstream road report from a confirmed rail impact. The [research notes](docs/RESEARCH.md#tisdale--armley) describe the Highway 335 location uncertainty.
- Use publication time for posts and revisions and measurement time for hourly discharge. Verify the replay before and after a source appears, and keep unknown stage, historical posting delay and alert time explicit.

## Historical warning comparison

- Rebuild the fixed `#compare-crossings` results with `python scripts/build_crossing_comparison.py`. The default view compares drainage-related inspection watches for track sections. Keep planning outlooks, actionable advisories, local disruptions and individual-crossing evidence distinct. Use the earliest verified publication of the applicable geography, including revisions and source maps. Preserve gauge qualifiers and station direction. Armley B4 belongs to the patrol section and its individual drainage remains unresolved. The [comparison method](docs/METHODS.md#historical-validation) documents both views. Only enable a live alert rule when separately requested.
