import unittest
from scripts.refresh_warnings import ITEMS, snapshot


def page(features=(), links=(), matched=0):
    return dict(type="FeatureCollection", features=list(features), links=list(links), numberMatched=matched)


class OfficialWarningsTest(unittest.TestCase):
    def test_verified_empty_corridor(self):
        result = snapshot(lambda _: page())
        self.assertEqual(result["alerts"], [])
        self.assertTrue(result["fetchedAt"])
        self.assertIn("bbox=", result["sourceUrl"])

    def test_pagination_cannot_omit_or_repeat_alerts(self):
        with self.assertRaisesRegex(ValueError, "Truncated"):
            snapshot(lambda _: page(matched=1))
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            snapshot(lambda _: page(links=[dict(rel="next", href=ITEMS + "?offset=100")]))
        with self.assertRaisesRegex(ValueError, "Invalid ECCC alert page URL"):
            snapshot(lambda _: page(links=[dict(rel="next", href="https://example.invalid/page")]))

    def test_unusable_geometry_does_not_become_a_clear_area(self):
        with self.assertRaises((KeyError, ValueError)):
            snapshot(lambda _: page(features=[dict(id="sample", properties={}, geometry=None)]))
