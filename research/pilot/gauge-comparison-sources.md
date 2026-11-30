# Gauge inputs for the Birch Creek and Armley comparison

The replay uses discharge in cubic metres per second. Both 2026 records begin at midnight CST on March 1. The fixed extracts preserve observations made before the first flood posts and water advisories under review.

| Station | Source measurements | Clock-hour observations used | Source quality |
| --- | --- | ---: | --- |
| Birch Creek near Elfros, 05MA011 | WSC five-minute provisional discharge, March 1–April 24 inclusive | 1,320 of 1,320 | All hourly values had blank qualifier, symbol, grade and additional qualifier fields. |
| Carrot River near Armley, 05KB003 | WSA hourly provisional discharge, March 1–May 7 inclusive | 1,632 of 1,632 | The chart supplies no individual measurement flags. |

For Birch, the federal response contained 15,832 of 15,840 expected five-minute observations. The missing times were 04:35, 04:40, 04:45 and 04:50 CST on both March 22 and April 20. No missing sample occurred on a clock hour. For Armley, the numeric series comes from the provincial chart's embedded data. Values in the extracts are instantaneous observations selected on the hour, without interpolation. The actual measurement-to-publication delay is unknown for both stations. [Federal Birch discharge query](https://wateroffice.ec.gc.ca/services/real_time_data/csv/inline?stations%5B%5D=05MA011&parameters%5B%5D=47&start_date=2026-03-01+06%3A00%3A00&end_date=2026-04-25+05%3A59%3A59) · [WSA Armley chart](https://www.wsask.ca/hydrographs/05KB003-hrly.html) · [Hourly extract](gauge-comparison-observations.csv)

The historical reference contains all 244 April and May dates per station for 2020–2023. It preserves the federal daily mean and its discharge qualifier for each date. Birch has 179 unqualified values, 64 ice-qualified values and one partial day. Armley has 174 unqualified values, 68 ice-qualified values and two estimates. The source is the federal GeoMet daily-mean service, copied into this project's station histories on October 28, 2026. The exact versions available during the floods have yet to be verified. [Federal daily-mean collection](https://api.weather.gc.ca/collections/hydrometric-daily-mean) · [Birch station archive](../../public/data/history/05MA011.json) · [Armley station archive](../../public/data/history/05KB003.json) · [Reference extract](gauge-comparison-baseline.csv)

The mapped Birch gauge projects about 202 m upstream on the crossing's channel. The Armley gauge is downstream of the three mapped outlets, including the large Carrot River crossing and two smaller tributaries. Its reading cannot supply individual flows at those bridges. The fourth candidate has no verified outlet. [Birch drainage study](../birch/drainage-method.md) · [Armley drainage study](../tisdale/armley-drainage-method.md)

## Reproducing the extracts

The fixed CSVs are sufficient for an offline replay. To re-extract them, save the federal CSV response and the WSA chart HTML from the links above, then run the following command from the repository root. It checks the reconstructed CSV contents before replacing them. An updated chart wrapper can reproduce the original observations, while revised data or expired source coverage trigger an error.

```sh
python3 research/pilot/extract_gauge_comparison.py path/to/birch.csv path/to/armley.html
```

The original federal CSV downloaded November 29, 2026 had SHA-256 `8877d7cf47b7a99c68517fb91902334eced366c8ea261c26ce4cf718a095228a`. The saved WSA chart had SHA-256 `8d755f94ad730ff74736d544ad44e557b71e82fd06b14ca55adb50a5b4ee09d7`.
