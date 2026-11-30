"""Check the shipped bridge catchments against the public structure inventory."""
import json
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]


class ArmleyDrainageBundleTest(unittest.TestCase):
    def test_four_inventory_structures_and_three_supported_catchments(self):
        bundle = json.loads((ROOT / 'public/data/armley-section-drainage.geojson').read_text())
        inventory = json.loads((ROOT / 'research/tisdale/candidate-bridges.geojson').read_text())
        assets = json.loads((ROOT / 'public/data/network.json').read_text())['assets']['features']
        bridge_assets = {f['properties']['sourceId']: f for f in assets if f['properties']['kind'] == 'bridge'}
        expected = {f['properties']['research_id']: f['properties']['source_id'] for f in inventory['features']}
        features = bundle['features']
        crossings = [f['properties'] for f in features if f['properties']['kind'] == 'crossing']
        self.assertCountEqual([p['bridgeId'] for p in crossings], ('B1', 'B2', 'B3', 'B4'))
        self.assertEqual({p['bridgeId']: p['sourceId'] for p in crossings}, expected)
        structures = {f['properties']['bridgeId']: f for f in features if f['properties']['kind'] == 'structure'}
        self.assertEqual(set(structures), expected.keys())
        for candidate, source in expected.items():
            self.assertEqual(structures[candidate]['properties']['sourceId'], source)
            self.assertEqual(structures[candidate]['geometry'], bridge_assets[source]['geometry'])

        catchments = [f for f in features if f['properties']['kind'] == 'crossing-catchment']
        self.assertCountEqual([f['properties']['bridgeId'] for f in catchments], ('B1', 'B2', 'B3'))
        areas = {f['properties']['bridgeId']: f['properties']['areaKm2'] for f in catchments}
        self.assertTrue(all(f['geometry']['type'] in ('Polygon', 'MultiPolygon') for f in catchments))
        for p in crossings:
            if p['bridgeId'] == 'B4':
                self.assertEqual(p['status'], 'unresolved')
                self.assertIsNone(p['areaKm2'])
            else:
                self.assertEqual(p['status'], 'modelled')
                self.assertEqual(areas[p['bridgeId']], p['areaKm2'])
                self.assertGreater(p['areaKm2'], 0)
                self.assertGreater(p['downstreamGaugeSteps'], 0)
                self.assertLess(p['cells'], bundle['drainage']['gaugeCells'])
