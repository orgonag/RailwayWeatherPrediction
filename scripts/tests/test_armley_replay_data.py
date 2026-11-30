"""Check the historical Armley evidence, source times and archived observations."""
from collections import Counter
from datetime import datetime, timedelta
import json
from pathlib import Path
import sys
import unittest

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
import build_armley_replay as replay


class ArmleyReplayTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive = json.loads(replay.OUTPUT.read_text())
        cls.reports = cls.archive['reports']
        cls.rows = cls.archive['gauge']['readings']
        cls.by_id = {r['id']: r for r in cls.reports}

    def test_offline_rebuild_matches_all_source_rows(self):
        from_csv = replay.csv_readings(replay.FLOW_CSV)
        ledger = json.loads(replay.LEDGER.read_text())
        self.assertEqual(replay.build(from_csv, ledger), self.archive)
        self.assertEqual(len(self.rows), 240)
        self.assertEqual(self.archive['startAt'], self.rows[0]['at'])
        self.assertEqual(self.rows[-1]['at'], '2026-05-08T05:00:00Z')
        self.assertEqual(self.archive['endExclusive'], '2026-05-08T06:00:00Z')
        self.assertTrue(all(r['level'] is None for r in self.rows))

    def test_peak_and_night_cutoffs_match_observations(self):
        highest = max(self.rows, key=lambda r: r['flow'])
        self.assertEqual(highest['at'], '2026-05-04T14:00:00Z')
        self.assertAlmostEqual(highest['flow'], 393.9, places=1)
        at = {r['at']: round(r['flow'], 1) for r in self.rows}
        self.assertEqual(at['2026-05-07T04:00:00Z'], 289.5)
        self.assertEqual(at['2026-05-08T04:00:00Z'], 243.3)

    def test_partial_or_invalid_gauge_series_rejected(self):
        for incomplete in (self.rows[:-1], [dict(self.rows[0], flow=None), *self.rows[1:]],
                           [dict(self.rows[0], flow=float('inf')), *self.rows[1:]]):
            with self.assertRaises(ValueError):
                replay.build(incomplete, self.reports)

    def test_distinct_reports_have_verifiable_release_order(self):
        self.assertEqual(len(self.by_id), len(self.reports))
        self.assertEqual(len({r['sourceUrl'] for r in self.reports}), len(self.reports))
        stamps = [r['publishedAt'] for r in self.reports]
        self.assertEqual(stamps, sorted(stamps))
        for r in self.reports:
            self.assertLessEqual(self.archive['startAt'], r['publishedAt'])
            self.assertLess(r['publishedAt'], self.archive['endExclusive'])
            self.assertTrue(r['sourceUrl'].startswith('https://'))
            self.assertIn(r['kind'], ('social', 'bulletin', 'news'))
            self.assertIn(r['scope'], ('local', 'regional'))
            with self.subTest(report=r['id']):
                versions = [v['publishedAt'] for v in r.get('revisions', [])]
                self.assertEqual(versions, sorted(set(versions)))
                self.assertTrue(all(r['publishedAt'] < v < self.archive['endExclusive'] for v in versions))
        social = [r for r in self.reports if r['kind'] == 'social']
        self.assertEqual(Counter(r['scope'] for r in social), {'local': 7, 'regional': 5})
        self.assertEqual(sum('www.facebook.com/' in r['sourceUrl'] for r in social), 11)
        x_post, = [r for r in social if 'x.com/' in r['sourceUrl']]
        self.assertEqual(x_post['canonicalUrl'], self.by_id['wsa-apr28']['sourceUrl'])

    def test_cutoffs_preserve_observations_edits_and_scene_precision(self):
        firsthand = self.by_id['traveller-hwy35']
        def instant(text):
            return datetime.fromisoformat(text.replace('Z', '+00:00'))
        delay = instant(firsthand['publishedAt']) - instant(firsthand['observedAt'])
        self.assertEqual(delay, timedelta(hours=6, minutes=13))
        broad = self.by_id['connaught-hwy335']
        located = self.by_id['hotline-hwy335']
        self.assertEqual(located['eventId'], broad['eventId'])
        self.assertEqual(instant(located['publishedAt']) - instant(broad['publishedAt']), timedelta(hours=2, minutes=54))
        self.assertEqual([r['id'] for r in self.reports if 'scene' in r], [located['id']])
        self.assertGreaterEqual(located['scene']['uncertaintyMetres'], 1000)
        self.assertNotIn('revisions', self.by_id['connaught-closure-map'])
        self.assertNotIn('revisions', self.by_id['wsa-may7'])
        self.assertGreater(self.by_id['may7-press-briefing']['publishedAt'], self.by_id['wsa-may7']['publishedAt'])


if __name__ == '__main__':
    unittest.main()
