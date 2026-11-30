# What drains to the Armley railway crossings?

The public railway inventory contains four candidate structures between calculated miles 114 and 117 on the Tisdale Subdivision. Three have a mapped channel and a defensible terrain-model outlet. The incident account mentions three affected bridges, but the available public evidence does not identify their asset records. Mileages below are calculated from public network calibration. [Federal railway network](https://open.canada.ca/data/en/dataset/ac26807e-a1e8-49fa-87bf-451175a859b8) · [Candidate structure records](candidate-bridges.geojson)

| Candidate | Estimated mile | Federal watercourse | Modelled upstream area | Offset from crossing to model cell | Contributing cells |
| --- | ---: | --- | ---: | ---: | ---: |
| B1 | 114.769 | Unnamed tributary | 163.84 km² | 11.3 m | 284,304 |
| B2 | 115.732 | Unnamed tributary | 4.95 km² | 15.4 m | 8,610 |
| B3 | 116.567 | Carrot River | 4,271.74 km² | 12.5 m | 7,387,773 |
| B4 | 116.880 | Unresolved | Unknown | — | — |

The three traced areas share zero contributing cells. They join farther downstream, before the Carrot River near Armley gauge. This explains why a road report can be relevant to one crossing and outside the other two, even when the whole area has high river flow. Gauge 05KB003 provides downstream context. Each bridge lacks a local water-level series in this study. [WSA gauge](https://www.wsask.ca/hydrographs/05KB003-hrly.html) · [Shipped catchments and checks](../../public/data/armley-section-drainage.geojson)

## Highway 335

The RM of Connaught's May 3 Facebook post placed a washout west of Armley. Reporting published at 1:27 p.m. CST placed the closure about four kilometres west of Highway 35. The replay can use that added detail from 1:27 p.m. onward. Measuring west along Highway 335 places the estimated centre in B1, **396 m from the B1/B3 divide**. B2's nearest boundary is 2,082 m from that point. The nearest mapped stream to the estimated centre is 44 m away. Following the federal flow direction from that reach leads to B1. [Public evidence ledger and source links](replay-reports.json) · [Road geocoding method](screening-results.json)

A one-kilometre uncertainty radius reflects the rounded distance and the unknown extent of the closure. It straddles B1 and B3 and falls clear of B2. The app therefore shows a boundary review for B1 and B3, an outside-area result for B2, and an unresolved drainage link for B4. The road account supplies no bridge observation. The model adds 40 m for its grid resolution when checking whether a reported location reaches any drainage boundary. This covers one approximately 19 × 31 m cell diagonal. Unsurveyed channels and the actual flow path during a flood can differ by more.

## Outlet and area checks

1. Match the four inventory records to the packaged Tisdale rail chain by public structure identifier and geometry. Derive the displayed rail section along that chain between its calculated mile 114 and 117 markers. Intersect each structure line with the federal National Hydro Network (NHN) channel layer. B1, B2 and B3 each intersect exactly one directed reach. B4 intersects none. Its nearest federal channel is 382.5 m from the structure. A check against Saskatchewan's published CanVec layer also found no crossing stream, with the nearest line about 388 m from the structure midpoint. Local drainage at B4 remains unresolved. [NHN Carrot River work unit 05KB000](https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_nhn_rhn/shp_en/05/nhn_rhn_05kb000_shp_en.zip) · [Saskatchewan watercourses](https://gis.saskatchewan.ca/arcgis/rest/services/Hydrography/MapServer/123)
2. At each supported intersection and at the gauge, select the nearest cell centre within 100 m carrying at least half the largest local HydroSHEDS v2 accumulation. Confirm that the nearest federal channel to the selected crossing cell is the intersecting reach. Trace every incoming D8 cell to delineate that outlet’s complete modelled catchment. Reject traces touching the input window boundary. Check the contributing-cell total against the independently supplied accumulation grid. This verifies consistency between two layers derived from the same terrain model. [HydroSHEDS v2 core layers](https://www.hydrosheds.org/products/hydrosheds-v2)
3. Follow the federal junction graph and, independently, each grid cell’s downstream direction. Both methods connect each supported crossing to the gauge's mainstem reach or snapped cell respectively. Its mapped station is 61.2 m from the federal reach and 77.6 m from the snapped gauge cell. All three crossing masks exclude the downstream gauge cell. The previously mapped 4,925.45 km² WSC gross gauge polygon remains a separate regional reference. [WSC basin methods](https://collaboration.cmc.ec.gc.ca/cmc/hydrometrics/www/HydrometricNetworkBasinPolygons/Read_me.pdf)
4. Polygonize each traced mask at its native resolution, preserve holes and disconnected polygon pieces, round coordinates to seven decimal places, and measure area in equal-area projection EPSG:6933. Rasterizing the exported boundaries back onto the full 4,680 × 8,028 input grid reproduced every contributing cell. Pairwise mask intersections found no shared cells. The shipped local stream overlay is clipped to the study vicinity for display. The catchments retain their full extents.

This is a retrospective application of the July 2026 HydroSHEDS v2 release to an earlier flood. It shows what today’s routing would have displayed using public observations from the selected review time. Spring ice, wetlands, drainage works, floodplain storage and event-specific overflow affect the contributing area. A basin assignment alone cannot establish water depth at a bridge, damage, or when an alert actually reached someone. [HydroSHEDS release announcement](https://newsletter.hydrosheds.org/archive/2026-07-09-newsletter)

## Rebuild the geometry

Use the same optional Python 3.13 GIS environment as Birch Creek. The input GeoTIFFs and federal archive can remain in an ignored cache. The downloader uses bounded HTTP ranges for the full-resolution source blocks. The builder validates hashes of source grid values, transforms and archive bytes before writing the GeoJSON.

```sh
python3.13 -m venv .cache/armley-gis
.cache/armley-gis/bin/pip install rasterio==1.5.2 shapely==2.2.0 pyproj==3.8.0 pyshp==3.1.10 numpy==2.5.5
.cache/armley-gis/bin/python research/tisdale/fetch_armley_grids.py .cache/armley-gis/inputs
curl -fL https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_nhn_rhn/shp_en/05/nhn_rhn_05kb000_shp_en.zip -o .cache/armley-gis/inputs/nhn.zip
.cache/armley-gis/bin/python research/tisdale/build_armley_drainage.py .cache/armley-gis/inputs .cache/armley-gis/inputs/nhn.zip
.cache/armley-gis/bin/python -m unittest discover -s research/tisdale -p test_armley_drainage.py
```

Contains HydroSHEDS v2 data modified by RailwayWeatherPrediction through outlet selection, upstream tracing and polygonization, distributed under CC BY 4.0. Contains federal rail and stream information licensed under the Open Government Licence – Canada. [HydroSHEDS v2 attribution](https://www.hydrosheds.org/products/hydrosheds-v2) · [Lehner et al. (2022)](https://doi.org/10.1029/2022EO220167) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada)
