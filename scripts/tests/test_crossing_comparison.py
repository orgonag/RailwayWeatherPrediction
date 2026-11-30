"""Prevent temporal, source and drainage leakage in the two-case replay."""
import json
import sys
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
import build_crossing_comparison as replay

T = replay.stamp('2018-05-01T00:00:00Z')
H = replay.HOUR


class CrossingComparisonTests(unittest.TestCase):
    def test_hourly_mean_needs_24_observations_with_valid_flags_and_accepts_zero(self):
        rows = [{'at': replay.iso(T + i * H), 'flowM3s': i, 'qualifier': 'unflagged'} for i in range(26)]
        _, means = replay.hourly_means(rows)
        self.assertIsNone(means[T + 22 * H])
        self.assertEqual(means[T + 23 * H], sum(range(24)) / 24)
        # A future extreme cannot move an earlier window.
        rows[-1]['flowM3s'] = 9_999
        self.assertEqual(replay.hourly_means(rows)[1][T + 23 * H], means[T + 23 * H])
        for bad in ['', 'ice', 'missing']:
            invalid = [dict(r) for r in rows]
            if not bad:
                invalid.pop(5)
            else:
                invalid[5]['qualifier'] = bad
            self.assertIsNone(replay.hourly_means(invalid)[1][T + 23 * H])

    def test_clock_traces_only_contiguous_opening_episode_and_preserves_gaps(self):
        history = {T - 5 * H: 100, T - 3 * H: 1, T - 2 * H: 10, T - H: 10, T: 10, T + H: 3}
        self.assertEqual(replay.first_gauge(history, T, T + 2 * H, 10), ('flagged', T - 2 * H, 10))
        del history[T - 3 * H]
        self.assertEqual(replay.first_gauge(history, T, T + 2 * H, 10), ('active-at-start', T - 2 * H, 10))
        self.assertEqual(replay.first_gauge({T + H: 10}, T, T + 2 * H, 10), ('incomplete', None, None))
        self.assertEqual(replay.first_gauge({T: 4, T + H: 10}, T, T + H, 10), ('no-flag', None, None))

    def test_social_eligibility_checks_kind_location_uncertainty_and_holes(self):
        area = {'type': 'Polygon', 'coordinates': [
            [[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]],
            [[.4, .4], [.4, .6], [.6, .6], [.6, .4], [.4, .4]]]}
        bridge = {'sourceId': 'fictional'}
        item = {'platform': 'Facebook', 'scope': 'located', 'point': [.2, .2], 'radius': 500}
        self.assertTrue(replay.eligible(item, bridge, area, 40, 'armley'))
        for change in ({'platform': 'News'}, {'scope': 'regional'}, {'point': [.5, .5]}, {'radius': None},
                       {'point': [.001, .8]}, {'point': [.399, .5]}, {'point': [1.01, .7]}):
            self.assertFalse(replay.eligible(item | change, bridge, area, 40, 'armley'))
        self.assertTrue(replay.eligible(item | {'platform': 'X', 'scope': 'crossing', 'asset': 'fictional'},
                                        bridge, None, 0, 'armley'))

    def test_combined_model_supports_actual_social_gain_and_unknown_onsets(self):
        self.assertEqual(replay.combined('flagged', T, T - H), ('flagged', T - H, 60))
        self.assertEqual(replay.combined('flagged', T, T + H), ('flagged', T, 0))
        self.assertEqual(replay.combined('active-at-start', T, T - H), ('active-at-start', T, None))
        self.assertEqual(replay.combined('incomplete', None, T), ('incomplete', None, None))
        self.assertEqual(replay.combined('no-flag', None, T), ('flagged', T, None))

    def test_published_comparison_rebuilds_and_agrees_with_independent_onsets(self):
        data = replay.build()
        self.assertEqual(data, json.loads(replay.OUTPUT.read_text()))
        birch, armley = data['sites']
        self.assertEqual([birch['baseline']['validDays'], armley['baseline']['validDays']], [179, 176])
        self.assertEqual(armley['baseline']['estimatedDays'], 2)
        for site, times in ((birch, ['2026-04-20T13:00:00Z', '2026-04-21T02:00:00Z', '2026-04-21T04:00:00Z']),
                            (armley, ['2026-04-25T02:00:00Z', '2026-04-28T06:00:00Z', '2026-04-28T19:00:00Z'])):
            self.assertEqual([s['firstAt'] for s in site['sensitivity']], times)
            for s in site['sensitivity']:
                for row in s['crossings']:
                    if row['id'] == 'B4':
                        self.assertEqual((row['gaugeStatus'], row['gainMinutes']), ('unresolved', None))
                    else:
                        self.assertEqual((row['gaugeAt'], row['combinedAt'], row['gainMinutes']),
                                         (s['firstAt'], s['firstAt'], 0))
        self.assertEqual(armley['socialCounts']['x'], 0)
        self.assertEqual(birch['sensitivity'][1]['earlierContext']['platform'], 'X')
        self.assertLess(armley['priorRegionalContext']['at'], armley['startAt'])
        self.assertTrue(all(c['at'] >= armley['startAt'] for c in armley['context']))
