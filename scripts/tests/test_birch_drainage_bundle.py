"""Check the offline-produced map against the shipped public rail, gauge and basin files."""
import json
from pathlib import Path
import unittest


DATA = Path(__file__).resolve().parents[2] / "public/data"


def read(name):
    return json.loads((DATA / name).read_text())


class BirchDrainageBundleTest(unittest.TestCase):
    def test_section_uses_one_real_chain_and_encloses_candidate_mileage(self):
        bundle = read("birch-section-drainage.geojson")
        features = {f["properties"]["kind"]: f for f in bundle["features"]}
        section = features["section"]["properties"]
        crossing = features["crossing"]["properties"]
        structure = next(f["properties"] for f in read("network.json")["assets"]["features"]
                         if f["properties"]["id"] == crossing["sourceId"])
        self.assertEqual(section["chainId"], structure["chainId"])
        self.assertEqual(section["mileageType"], "calculated")
        self.assertLessEqual(section["startMp"], structure["mpEnd"])
        self.assertGreaterEqual(section["endMp"], structure["mp"])
        self.assertEqual(len(bundle["features"]), len(features))
        self.assertTrue(all(f["properties"]["sectionId"] == bundle["sectionId"] for f in features.values()))

    def test_crossing_and_gauge_have_distinct_basins_and_sources(self):
        bundle = read("birch-section-drainage.geojson")
        meta = bundle["drainage"]
        features = {f["properties"]["kind"]: f for f in bundle["features"]}
        station = features["gauge"]["properties"]["station"]
        gauge_basin = next(f for f in read("basins.geojson")["features"] if f["properties"]["StationNum"] == station)
        self.assertEqual(meta["grossGaugeAreaKm2"], gauge_basin["properties"]["Area_km2"])
        self.assertNotEqual(features["crossing-catchment"]["geometry"], gauge_basin["geometry"])
        self.assertEqual(features["crossing-catchment"]["properties"]["areaKm2"], meta["areaKm2"])
        self.assertAlmostEqual(meta["grossGaugeCoveragePercent"],
                               100 * meta["overlapWithGrossGaugeKm2"] / meta["grossGaugeAreaKm2"], places=2)
        self.assertGreater(meta["cells"], meta["gaugeCells"])
        self.assertGreater(meta["gaugeUpstreamM"], 0)
        self.assertLessEqual(meta["outletSnapM"], 100)
        self.assertEqual(len(features["upstream-network"]["geometry"]["coordinates"]), meta["upstreamReachCount"])
        self.assertTrue(meta["sourceUrl"].startswith("https://"))
