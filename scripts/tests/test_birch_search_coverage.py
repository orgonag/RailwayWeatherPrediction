"""Check geographic search coverage against the actual crossing model."""
import json
import math
from pathlib import Path
import re
import sys
import unittest

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
from search_birch_social import X_QUERIES


def kilometres(a, b):
    lon_a, lat_a, lon_b, lat_b = map(math.radians, [*a, *b])
    h = math.sin((lat_a - lat_b)/2)**2 + math.cos(lat_a)*math.cos(lat_b)*math.sin((lon_a - lon_b)/2)**2
    return 12742*math.asin(math.sqrt(h))


class BirchSearchCoverageTest(unittest.TestCase):
    def test_geo_query_covers_both_halves_of_the_catchment_bounds(self):
        circles = [list(map(float, parts)) for parts in re.findall(
            r'point_radius:\[(-?[\d.]+) (-?[\d.]+) ([\d.]+)km\]', X_QUERIES[0])]
        bundle = json.loads((SCRIPTS.parent/'public/data/birch-section-drainage.geojson').read_text())
        shape = next(f['geometry'] for f in bundle['features'] if f['properties']['kind'] == 'crossing-catchment')
        polygons = [shape['coordinates']] if shape['type'] == 'Polygon' else shape['coordinates']
        vertices = [coord for polygon in polygons for coord in polygon[0]]
        west, east = min(p[0] for p in vertices), max(p[0] for p in vertices)
        south, north = min(p[1] for p in vertices), max(p[1] for p in vertices)
        middle = (north+south)/2
        for lo, hi in [(south, middle), (middle, north)]:
            corners = [(x,y) for x in (west,east) for y in (lo,hi)]
            self.assertTrue(any(all(kilometres((lon,lat), corner) < radius for corner in corners)
                                for lon, lat, radius in circles))
