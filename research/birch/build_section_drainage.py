"""Build the Birch crossing pilot from pinned federal vectors and bounded HydroSHEDS v2 grids.

Run fetch_drainage_grids.py first. See drainage-method.md for inputs and commands.
GIS libraries are only required for rebuilding the shipped GeoJSON.
"""
import argparse
from collections import defaultdict
from hashlib import file_digest, sha256
from io import BytesIO
import json
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.features import shapes
from shapely import get_parts, make_valid, orient_polygons, set_precision, transform, union_all
from shapely.geometry import MultiLineString, Point, mapping, shape
from shapely.ops import substring
import shapefile

from fetch_drainage_grids import SOURCE

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "public/data"
SECTION_ID = "birch-elfros-wynyard"
CHAIN = "ch_635fd1d3aa8f0e77"
STATION = "05MA011"
REACH = "456777110e5e4614b21b9ef46300dda5"
NHN_URL = "https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_nhn_rhn/shp_en/05/nhn_rhn_05ma000_shp_en.zip"
NHN_HASH = "3dde17aeeb48ff2e62d5d1e386f60afd9c51b24a5e0aa1effb49be35e4312af0"
DOC = "https://www.hydrosheds.org/products/hydrosheds-v2"
OFFSETS = {1: (0, 1), 2: (1, 1), 4: (1, 0), 8: (1, -1),
           16: (0, -1), 32: (-1, -1), 64: (-1, 0), 128: (-1, 1)}
TO_METRES = Transformer.from_crs(4326, 32613, always_xy=True).transform
FROM_METRES = Transformer.from_crs(32613, 4326, always_xy=True).transform
TO_EQUAL_AREA = Transformer.from_crs(4326, 6933, always_xy=True).transform


def read(name):
    return json.loads(name.read_text())


def geo_feature(kind, geometry, **properties):
    return {"type": "Feature", "properties": {"kind": kind, "sectionId": SECTION_ID, **properties},
            "geometry": mapping(geometry)}


def rail_data():
    network = read(DATA / "network.json")
    source = read(ROOT / "research/birch/candidate-crossing.geojson")["features"][0]["properties"]
    assets = [f for f in network["assets"]["features"] if f["properties"].get("chainId") == CHAIN]
    asset = next(f for f in assets if f["properties"]["id"] == source["nrwn_id"])
    track = next(f for f in network["tracks"]["features"] if f["properties"]["id"] == CHAIN)
    line = transform(shape(track["geometry"]), TO_METRES, interleaved=False)
    markers = {p["properties"]["mp"]: p for p in assets if p["properties"]["kind"] == "milepost"}
    segment = substring(line, *(line.project(transform(shape(markers[m]["geometry"]), TO_METRES, interleaved=False))
                                for m in (100, 99)))
    section = geo_feature("section", transform(segment, FROM_METRES, interleaved=False), chainId=CHAIN,
                          subdivision="Wynyard", startMp=99, endMp=100, mileageType="calculated",
                          scope="Pilot display section between calculated references on the same rail chain.",
                          chainKmAtMp99=markers[99]["properties"]["positions"][0]["positionKm"],
                          chainKmAtMp100=markers[100]["properties"]["positions"][0]["positionKm"])
    return section, asset


def upstream_lines(nhn_file, structure):
    with nhn_file.open("rb") as f:
        if file_digest(f, "sha256").hexdigest() != NHN_HASH:
            raise ValueError("NHN source archive checksum changed.")
    with ZipFile(nhn_file) as archive:
        stem = next(n[:-4] for n in archive.namelist() if "NLFLOW" in n and n.endswith(".shp"))
        files = {ext: BytesIO(archive.read(f"{stem}.{ext}")) for ext in ("shp", "shx", "dbf")}
    with shapefile.Reader(**files, encoding="latin1") as reader:
        incoming = defaultdict(list)
        for record in reader.iterRecords():
            if record["DIRECTION"] == 1:
                incoming[record["TO_JUNCT"]].append((record["FROM_JUNCT"], record.oid))
            if record["NID"] == REACH:
                if record["DIRECTION"] != 1 or record["NAME_1"] != "Birch Creek":
                    raise ValueError("Birch reach no longer matches its name and flow direction.")
                creek = shape(reader.shape(record.oid).__geo_interface__)
                start = record["FROM_JUNCT"]
        outlet = creek.intersection(structure)
        if outlet.geom_type != "Point":
            raise ValueError("Expected one stream/structure intersection.")
        upstream = [substring(creek, 0, creek.project(outlet))]
        pending = [start]
        visited = set()
        while pending:
            for previous, record_number in incoming[pending.pop()]:
                if record_number not in visited:
                    visited.add(record_number)
                    upstream.append(shape(reader.shape(record_number).__geo_interface__))
                    pending.append(previous)
    # Never invent a junction or traverse NHN reaches of unknown direction.
    lines = [line for reach in upstream for line in get_parts(reach)]
    return creek, outlet, MultiLineString(lines), len(visited) + 1


def snap(target, counts):
    """Select the nearest centre of a high-accumulation channel within 100 metres."""
    target_m = transform(target, TO_METRES, interleaved=False)
    choices = []
    row, col = counts.index(target.x, target.y)
    radius = 8  # One 1-arcsecond pixel here is approximately 19 by 31 metres.
    window = rasterio.windows.Window(col - radius, row - radius, 2 * radius + 1, 2 * radius + 1)
    grid = counts.read(1, window=window, masked=True)
    invalid = np.ma.getmaskarray(grid)
    for (dy, dx), value in np.ndenumerate(grid.data):
        if invalid[dy, dx] or value <= 0:
            continue
        pt = Point(counts.xy(row - radius + dy, col - radius + dx))
        distance = target_m.distance(transform(pt, TO_METRES, interleaved=False))
        if distance <= 100:
            choices.append((distance, int(value), pt))
    if not choices:
        raise ValueError("No modelled channel found near the mapped position.")
    half_peak = max(count for _, count, _ in choices) / 2
    return min((c for c in choices if c[1] >= half_peak), key=lambda c: c[0])


def upstream_mask(direction, outlet):
    """Reverse the eight published D8 directions and reject a truncated watershed."""
    height, width = direction.shape
    # Byte buffers avoid one NumPy scalar allocation for each neighbour of each cell.
    codes = memoryview(direction).cast("B")
    visited = bytearray(height * width)
    stack = [outlet[0] * width + outlet[1]]
    visited[stack[0]] = 1
    steps = [(dy * width + dx, code) for code, (dy, dx) in OFFSETS.items()]
    while stack:
        current = stack.pop()
        row, col = divmod(current, width)
        if row in (0, height - 1) or col in (0, width - 1):
            raise ValueError("Catchment reaches input window boundary. Enlarge window and rerun.")
        for offset, code in steps:
            source = current - offset
            if not visited[source] and codes[source] == code:
                visited[source] = 1
                stack.append(source)
    return np.frombuffer(visited, dtype="uint8").reshape(direction.shape)


def polygons(mask, transform_grid):
    pieces = [shape(geom) for geom, _ in shapes(mask, mask=mask.astype(bool), transform=transform_grid)]
    return union_all([part for geom in pieces for part in get_parts(make_valid(geom))
                      if part.geom_type in ("Polygon", "MultiPolygon")])


def square_km(geometry):
    return transform(geometry, TO_EQUAL_AREA, interleaved=False).area / 1_000_000


def rounded_geometry(geom):
    return orient_polygons(set_precision(geom, 0.0000001))


def grid_digest(dataset, values):
    header = json.dumps([str(dataset.crs), list(dataset.transform), *values.shape],
                        separators=(",", ":")).encode()
    return sha256(header + values.tobytes()).hexdigest()


def build(grid_dir, nhn):
    segment, asset = rail_data()
    creek, outlet, upstream, reach_count = upstream_lines(nhn, shape(asset["geometry"]))
    gauge = next(f for f in read(DATA / "gauges.json")["gauges"] if f["station"] == STATION)
    gauge_point = Point(gauge["lon"], gauge["lat"])
    metric_creek = transform(creek, TO_METRES, interleaved=False)
    gauge_m = transform(gauge_point, TO_METRES, interleaved=False)
    along = metric_creek.project(transform(outlet, TO_METRES, interleaved=False)) - metric_creek.project(gauge_m)
    if along <= 0:
        raise ValueError("Gauge must project upstream of the rail crossing on the federal flowline.")

    with rasterio.open(grid_dir / "ACC.tif") as counts, rasterio.open(grid_dir / "DIR.tif") as directions:
        if (directions.crs.to_epsg() != 4326 or counts.crs != directions.crs
                or directions.res != counts.res):
            raise ValueError("DIR and ACC grid georeferences differ.")
        outlet_distance, accumulation, model_point = snap(outlet, counts)
        gauge_distance, gauge_acc, model_gauge = snap(gauge_point, counts)
        data = directions.read(1)
        mask = upstream_mask(data, directions.index(model_point.x, model_point.y))
        count = int(mask.sum())
        if count != accumulation:
            raise ValueError(f"Traced {count} cells but independent ACC raster says {accumulation}.")
        grow, gcol = directions.index(model_gauge.x, model_gauge.y)
        if not mask[grow, gcol] or gauge_acc >= accumulation:
            raise ValueError("Upstream gauge must drain to a distinct downstream crossing cell.")
        catchment = rounded_geometry(polygons(mask, directions.transform))
        source_digests = {"DIR": grid_digest(directions, data), "ACC": grid_digest(counts, counts.read(1))}
        if source_digests != {
            "DIR": "496d2e805084e1bdcf428e63f193c620616592787eeedd464949aab50a5d1ae0",
            "ACC": "320e7d510c1a478e77dcfa0d5b9ca3ac16a5a0d2f2bda26b000417c28e619836",
        }:
            raise ValueError("Source grid values or georeferences changed. Review the new model before publishing.")
    wsc = next(f for f in read(DATA / "basins.geojson")["features"] if f["properties"]["StationNum"] == STATION)
    gross = shape(wsc["geometry"])
    area = square_km(catchment)
    common = square_km(gross.intersection(catchment))
    meta = {
        "method": "Reverse D8 trace to the rail crossing using HydroSHEDS v2 at 1 arc-second.",
        "areaKm2": round(area, 2),
        "limitations": "Modelled surface runoff on Prairie terrain. Wetlands, ditches, culverts, ice and event-specific connections may change actual flow. The full area was reconstructed using a terrain product released after April 21, 2026.",
        "sourceUrl": DOC,
        "modelRelease": "2026-07", "routingBasis": "modelled-crossing-catchment",
        "crossingOutlet": list(outlet.coords[0]), "modelOutlet": list(model_point.coords[0]),
        "outletSnapM": round(outlet_distance, 1), "gaugeModelSnapM": round(gauge_distance, 1),
        "gaugeToCreekM": round(metric_creek.distance(gauge_m), 1), "gaugeUpstreamM": round(along, 1),
        "cells": count, "gaugeCells": gauge_acc, "upstreamReachCount": reach_count,
        "grossGaugeAreaKm2": wsc["properties"]["Area_km2"], "overlapWithGrossGaugeKm2": round(common, 2),
        "grossGaugeCoveragePercent": round(100 * common / wsc["properties"]["Area_km2"], 2),
        "sourceWindowSha256": source_digests, "nhnArchiveSha256": NHN_HASH,
        "sources": [
            {"name": "HydroSHEDS v2 · Lehner et al. (2022). Modified by RWP to delineate a rail crossing.",
             "url": DOC, "license": "CC BY 4.0", "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
             "files": [SOURCE.format(kind=k) for k in ("DIR", "ACC")]},
            {"name": "Natural Resources Canada · National Hydro Network 05MA000, 2017",
             "url": NHN_URL, "license": "Open Government Licence – Canada"},
            {"name": "Natural Resources Canada · National Railway Network", "url": asset["properties"]["sourceUrl"]},
            {"name": "ECCC / Water Survey of Canada · gauge and gross catchment",
             "url": "https://wateroffice.ec.gc.ca/report/real_time_e.html?stn=05MA011"}],
    }
    features = [
        geo_feature("crossing-catchment", catchment, areaKm2=meta["areaKm2"], name="Modelled drainage to the rail crossing"),
        geo_feature("upstream-network", rounded_geometry(upstream), reachCount=reach_count, name="Mapped upstream channels"),
        geo_feature("creek", creek, name="Birch Creek", sourceId=REACH),
        segment,
        geo_feature("crossing", outlet, sourceId=asset["properties"]["sourceId"], name="Candidate Birch Creek rail crossing",
                    calculatedMpMin=asset["properties"]["mpEnd"], calculatedMpMax=asset["properties"]["mp"]),
        geo_feature("gauge", gauge_point, station=STATION, name="Birch Creek near Elfros"),
    ]
    return {"type": "FeatureCollection", "schemaVersion": 1, "sectionId": SECTION_ID, "drainage": meta, "features": features}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("grids", type=Path)
    parser.add_argument("nhn_zip", type=Path)
    args = parser.parse_args()
    result = build(args.grids, args.nhn_zip)
    output = DATA / "birch-section-drainage.geojson"
    output.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n")
    print(json.dumps(result["drainage"], indent=2))
