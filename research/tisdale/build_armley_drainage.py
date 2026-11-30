"""Delineate the public Tisdale candidate crossings from NHN and HydroSHEDS v2."""
import argparse
from collections import defaultdict
from hashlib import file_digest
from io import BytesIO
import json
from pathlib import Path
import sys
from zipfile import ZipFile

import numpy as np
import rasterio
from rasterio.features import rasterize
import shapefile
from shapely import transform
from shapely.geometry import Point, box, mapping, shape
from shapely.ops import substring

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'public/data'
sys.path.insert(0, str(ROOT / 'research/birch'))
from build_section_drainage import (FROM_METRES, OFFSETS, TO_METRES, grid_digest, polygons,
                                    rounded_geometry, snap, square_km, upstream_mask)
from fetch_drainage_grids import SOURCE

STATION = '05KB003'
CHAIN = 'ch_9824b6b2214cbb50'
NHN = 'https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_nhn_rhn/shp_en/05/nhn_rhn_05kb000_shp_en.zip'
NHN_HASH = '490aebdf13d58664c03d57b93a34ce4408fce2326309ce25af0b14ac4a02ea79'
GRID_HASH = {'DIR': 'd27e88d0fc2cb098b0610962b193b35552057262182f6cf7e52b1a8586c73481',
             'ACC': 'b83d1ef0f63a884e3c02bb28257bd354d612ad4ba341d3cbd02d40989b9c7c0f'}
LOCAL_STREAMS = box(-104.105, 53.095, -104.002, 53.165)
NHN_GAUGE_REACH = 'ecc4aac711e74c6886e1276e46f72894'
SECTION = 'tisdale-armley'


def feature(kind, geometry, **properties):
    return {'type': 'Feature', 'geometry': mapping(geometry),
            'properties': {'kind': kind, 'sectionId': SECTION, **properties}}


def metric(geom):
    return transform(geom, TO_METRES, interleaved=False)


def rail():
    network = json.loads((DATA / 'network.json').read_text())
    assets = {f['properties']['id']: f for f in network['assets']['features']
              if f['properties'].get('chainId') == CHAIN}
    track = next(f for f in network['tracks']['features'] if f['properties']['id'] == CHAIN)
    line = metric(shape(track['geometry']))
    markers = {f['properties']['mp']: shape(f['geometry']) for f in assets.values()
               if f['properties']['kind'] == 'milepost'}
    segment = substring(line, *(line.project(metric(markers[m])) for m in (114, 117)))
    section = feature('section', transform(segment, FROM_METRES, interleaved=False), chainId=CHAIN,
                      subdivision='Tisdale', startMp=114, endMp=117, mileageType='calculated')
    candidates = json.loads((ROOT / 'research/tisdale/candidate-bridges.geojson').read_text())
    for item in candidates['features']:
        asset = assets[item['properties']['source_id']]
        if asset['properties']['kind'] != 'bridge' or asset['geometry'] != item['geometry']:
            raise ValueError('Public rail structure geometry or classification has changed.')
    return section, candidates['features']


def hydro_network(nhn):
    with nhn.open('rb') as data:
        if file_digest(data, 'sha256').hexdigest() != NHN_HASH:
            raise ValueError('Review the changed NHN source before rebuilding.')
    with ZipFile(nhn) as archive:
        stem = next(n[:-4] for n in archive.namelist() if 'NLFLOW' in n and n.endswith('.shp'))
        files = {ext: BytesIO(archive.read(f'{stem}.{ext}')) for ext in ('shp', 'shx', 'dbf')}
    rows, geometries, downstream = {}, {}, defaultdict(list)
    with shapefile.Reader(**files, encoding='latin1') as layers:
        for row in layers.iterShapeRecords():
            r = row.record
            rows[r['NID']] = r
            geometries[r['NID']] = shape(row.shape.__geo_interface__)
            if r['DIRECTION'] == 1:
                downstream[r['FROM_JUNCT']].append(r['NID'])
    return rows, geometries, downstream


def reaches(nid, goal, rows, downstream):
    stack, visited = [nid], set()
    while stack:
        current = stack.pop()
        if current == goal:
            return True
        if current not in visited:
            visited.add(current)
            stack.extend(downstream[rows[current]['TO_JUNCT']])
    return False


def steps_to_gauge(data, start, gauge):
    row, col = start
    seen = set()
    while (row, col) != gauge:
        if ((row, col) in seen or not (0 <= row < data.shape[0] and 0 <= col < data.shape[1])
                or data[row, col] not in OFFSETS):
            raise ValueError('Outlet drainage does not connect to the independently snapped gauge.')
        seen.add((row, col))
        dy, dx = OFFSETS[data[row, col]]
        row, col = row + dy, col + dx
    return len(seen)


def build(grids, nhn):
    section, candidates = rail()
    rows, geoms, downstream = hydro_network(nhn)
    local = {nid: g for nid, g in geoms.items() if g.intersects(LOCAL_STREAMS)}
    metres = {nid: metric(g) for nid, g in local.items()}
    gauge = next(g for g in json.loads((DATA / 'gauges.json').read_text())['gauges']
                 if g['station'] == STATION)
    gauge_point = Point(gauge['lon'], gauge['lat'])
    gauge_reach = min(metres, key=lambda n: metres[n].distance(metric(gauge_point)))
    if gauge_reach != NHN_GAUGE_REACH:
        raise ValueError('Gauge association changed.')
    features = [section, feature('gauge', gauge_point, station=STATION, name='Carrot River near Armley')]
    reach_bridges, common_cells = {}, {}
    with rasterio.open(grids / 'DIR.tif') as directions, rasterio.open(grids / 'ACC.tif') as counts:
        data = directions.read(1)
        digests = {'DIR': grid_digest(directions, data), 'ACC': grid_digest(counts, counts.read(1))}
        if digests != GRID_HASH:
            raise ValueError('Review the changed source grid values or georeferences before rebuilding.')
        gauge_dist, gauge_cells, model_gauge = snap(gauge_point, counts)
        gauge_ij = directions.index(model_gauge.x, model_gauge.y)
        masks = {}
        for item in candidates:
            name = item['properties']['research_id']
            structure = shape(item['geometry'])
            source_id = item['properties']['source_id']
            properties = {'bridgeId': name, 'sourceId': source_id, 'estimatedMp': item['properties']['estimated_mp']}
            features.append(feature('structure', structure, name=f'{name} · public rail structure', **properties))
            hits = [nid for nid, geom in local.items() if geom.intersects(structure)]
            if not hits:
                nearest = min(metres, key=lambda n: metres[n].distance(metric(structure)))
                distance = metres[nearest].distance(metric(structure))
                features.append(feature('crossing', structure.interpolate(.5, normalized=True), **properties,
                                        name='Watercourse unresolved', status='unresolved', areaKm2=None,
                                        nearestFlowlineM=round(distance, 1),
                                        note=f'No federal flowline intersects this structure. The nearest mapped channel is {distance:.0f} m away. Its contributing area is unknown.'))
                continue
            if len(hits) != 1 or rows[hits[0]]['DIRECTION'] != 1:
                raise ValueError(f'{name} has an ambiguous stream intersection.')
            reach = hits[0]
            reach_bridges[reach] = name
            point = local[reach].intersection(structure)
            if point.geom_type != 'Point' or not reaches(reach, gauge_reach, rows, downstream):
                raise ValueError('The intersecting stream must have a directed path to the public gauge.')
            distance, accumulation, model_point = snap(point, counts)
            if min(metres, key=lambda n: metres[n].distance(metric(model_point))) != reach:
                raise ValueError('Snapped cell is nearer a different public stream.')
            ij = directions.index(model_point.x, model_point.y)
            mask = upstream_mask(data, ij)
            if int(mask.sum()) != accumulation or mask[gauge_ij]:
                raise ValueError('Independent accumulation or downstream gauge check failed.')
            steps = steps_to_gauge(data, ij, gauge_ij)
            for previous, other in masks.items():
                common_cells[f'{previous}-{name}'] = int(np.count_nonzero(mask & other))
            masks[name] = mask
            area = rounded_geometry(polygons(mask, directions.transform))
            if not area.is_valid or not np.array_equal(
                    rasterize([(area, 1)], out_shape=data.shape, transform=directions.transform), mask):
                raise ValueError('Exported polygon must cover exactly the traced cells.')
            km2 = round(square_km(area), 2)
            watercourse = rows[reach]['NAME_1'] or 'Unnamed tributary'
            features.append(feature('crossing', point, **properties, name=watercourse, areaKm2=km2,
                                    status='modelled', nhnId=reach, outletSnapM=round(distance, 1),
                                    modelOutlet=list(model_point.coords[0]), cells=accumulation,
                                    downstreamGaugeSteps=steps,
                                    note=f'{watercourse}. The mapped channel crosses the structure and flows downstream to the Armley gauge. The terrain model places the outlet {distance:.0f} m from the mapped crossing.'))
            features.append(feature('crossing-catchment', area, bridgeId=name, areaKm2=km2,
                                    name=f'{name} · modelled upstream area'))
    for nid, geom in local.items():
        if rows[nid]['TYPE'] != 1:
            continue
        clipped = geom.intersection(LOCAL_STREAMS)
        if clipped.geom_type in ('LineString', 'MultiLineString'):
            features.append(feature('stream', rounded_geometry(clipped), sourceId=nid,
                                    bridgeId=reach_bridges.get(nid), name=rows[nid]['NAME_1'] or 'Unnamed watercourse'))
    metadata = {
        'method': 'Federal stream and railway intersections locate each outlet. A 1 arc-second HydroSHEDS v2 flow-direction trace maps the area draining to it.',
        'limitations': 'The terrain model was released in July 2026. Wetlands, ditches, culverts, ice and floodplain storage can change spring runoff. The incident account identifies three affected bridges without public asset identifiers.',
        'modelRelease': '2026-07', 'edgeToleranceM': 40, 'gaugeStation': STATION,
        'gaugeModelSnapM': round(gauge_dist, 1), 'gaugeToFlowlineM': round(metres[gauge_reach].distance(metric(gauge_point)), 1),
        'gaugeCells': gauge_cells, 'gaugeModelOutlet': list(model_gauge.coords[0]),
        'sharedCells': common_cells, 'sourceWindowSha256': digests, 'nhnArchiveSha256': NHN_HASH,
        'sources': [
            {'name': 'HydroSHEDS v2 · Lehner et al. (2022). Crossing catchments derived by RWP.',
             'url': 'https://www.hydrosheds.org/products/hydrosheds-v2', 'license': 'CC BY 4.0',
             'licenseUrl': 'https://creativecommons.org/licenses/by/4.0/', 'files': [SOURCE.format(kind=k) for k in GRID_HASH]},
            {'name': 'Natural Resources Canada · National Hydro Network, Carrot River (05KB000)',
             'url': NHN, 'license': 'Open Government Licence – Canada'},
            {'name': 'Natural Resources Canada · National Railway Network',
             'url': 'https://open.canada.ca/data/en/dataset/ac26807e-a1e8-49fa-87bf-451175a859b8',
             'license': 'Open Government Licence – Canada'},
            {'name': 'Saskatchewan Water Security Agency · Carrot River near Armley',
             'url': 'https://www.wsask.ca/hydrographs/05KB003-hrly.html'}
        ]}
    return {'type': 'FeatureCollection', 'sectionId': SECTION, 'schemaVersion': 1, 'drainage': metadata, 'features': features}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('grids', type=Path)
    parser.add_argument('nhn_zip', type=Path)
    args = parser.parse_args()
    result = build(args.grids, args.nhn_zip)
    output = DATA / 'armley-section-drainage.geojson'
    output.write_text(json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(',', ':')) + '\n')
    print(f'Built {len(result["features"])} features.')
