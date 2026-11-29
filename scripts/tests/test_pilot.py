import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
from pilot_delivery import receipt
from pilot_review import review
from pilot_scorecard import score, replay_window


class ReplayTests(unittest.TestCase):
    def test_published_scorecard_matches_case_evidence(self):
        root = SCRIPTS.parent
        actual = score(json.loads((root / 'research/pilot/replay.json').read_text()))
        self.assertEqual(actual, json.loads((root / 'public/data/pilot-scorecard.json').read_text()))
        self.assertTrue(all(case['additionalLeadHours'] is None for case in actual['windows']))
        self.assertNotIn('highway16', actual['windows'][0]['withLocalReports']['evidence'])
        self.assertIn('highway335', actual['windows'][1]['withLocalReports']['localContext'])

    def test_timing_duplicate_and_day_only_crossing(self):
        window = {'from': '2040-03-01', 'through': '2040-03-04', 'basin': 'sample',
                  'outcome': 'verified-impact', 'firstImpactAt': '2040-03-03T12:00:00+00:00',
                  'archiveComplete': True}
        first = {'basin': 'sample', 'id': 'example', 'layer': 'social',
                 'relevance': 'verified-crossing', 'published': '2040-03-03T10:00:00+00:00'}
        events = [first, dict(first, published='2040-03-03T11:00:00+00:00')]
        zone = ZoneInfo('America/Regina')
        combined = replay_window(window, events, zone, True)
        self.assertEqual(combined['historicalLeadHours'], 2)
        self.assertEqual(combined['firsthandCandidates'], ['example'])
        self.assertTrue(replay_window(window, events, zone, False)['missedBeforeImpact'])
        self.assertIsNone(replay_window(dict(window, archiveComplete=False),
                                        events, zone, True)['historicalLeadHours'])
        late = replay_window(window, [dict(first, published='2040-03-03T14:00:00+00:00')], zone, True)
        self.assertIsNone(late['historicalLeadHours'])
        self.assertTrue(late['missedBeforeImpact'])
        events.append(dict(first, id='imprecise', published='2040-03-03'))
        self.assertIsNone(replay_window(window, events, zone, True)['historicalLeadHours'])
        self.assertFalse(replay_window(window, events, zone, True)['missedBeforeImpact'])

    def test_verified_quiet_and_unverified_control(self):
        window = {'from': '2040-03-01', 'through': '2040-03-04', 'basin': 'sample',
                  'outcome': 'verified-quiet', 'archiveComplete': True}
        self.assertEqual(replay_window(window, [], ZoneInfo('UTC'), True)['quietDayFalseFlags'], 0)
        self.assertIsNone(replay_window(dict(window, outcome='unverified-control'), [],
                                        ZoneInfo('UTC'), True)['quietDayFalseFlags'])


class DeliveryTests(unittest.TestCase):
    def test_public_receipt_minimizes_data_and_monthly_counts_are_unique(self):
        observed = '2040-03-03T10:00:00+00:00'
        status = {'runId': 7, 'release': 'example', 'feeds': {'weather': {'state': 'retained'}}}
        report = {'id': 'a' * 24, 'firstSeenAt': observed, 'publishedAt': observed,
                  'location': 'Sample creek', 'hazard': 'High water',
                  'mentions': [{'sourceUrl': 'https://example.invalid/entry'}]}
        social = {'pilot': 'birch-elfros', 'schemaVersion': 1, 'checkedAt': observed,
                  'sources': [{'id': 'example', 'status': 'ok', 'checkedAt': observed, 'candidatesChecked': 5}],
                  'reports': [report]}
        capture = receipt(status, social, 'example', '7', '2040-03-03T10:10:00Z')
        self.assertNotIn('example.invalid', json.dumps(capture))
        self.assertEqual(receipt(status, social, 'example', '7', '2040-03-12T10:10:00Z')['reports'], [])
        with self.assertRaises(ValueError):
            receipt(status, social, 'example', '8', observed)
        captures = [capture, capture, dict(capture, runId='8', verifiedPublicAt='2040-03-04T09:00:00Z')]
        result = review(captures, datetime(2040, 3, 1, tzinfo=timezone.utc),
                        datetime(2040, 3, 5, tzinfo=timezone.utc))
        self.assertEqual(result['deploymentsVerified'], 2)
        self.assertEqual(result['distinctVisibleReports'], 1)
        self.assertEqual(result['distinctSourceChecks']['example']['ok'], 1)
        versions = list(result['reports'][report['id']].values())
        self.assertEqual(versions[0]['minutesFromCollectionToPublicCheck'], 10)
        self.assertEqual(result['feedEntriesExaminedAcrossChecks']['example'], 5)
        later = review(captures, datetime(2040, 3, 4, tzinfo=timezone.utc),
                       datetime(2040, 3, 5, tzinfo=timezone.utc))
        self.assertEqual(later['distinctSourceChecks'], {})
        self.assertIsNone(next(iter(later['reports'][report['id']].values()))['minutesFromCollectionToPublicCheck'])

        variants = [dict(capture, runId=key, workflowEvent=event) for key, event in
                    [('7-1','schedule'), ('7-2','schedule'), ('8-1','workflow_dispatch'), ('9-1','schedule')]]
        scheduled = review(variants, datetime(2040, 3, 1, tzinfo=timezone.utc),
                           datetime(2040, 3, 5, tzinfo=timezone.utc))
        self.assertEqual(scheduled['deploymentsVerified'], 4)
        self.assertEqual(scheduled['independentScheduledDeployments'], 2)
        self.assertEqual([r['runId'] for r in scheduled['lastTwoScheduledChecks']], ['7', '9'])


if __name__ == '__main__':
    unittest.main()
