"""The fixed April replay stays within its public evidence window."""
from collections import Counter
from datetime import date, datetime, timedelta, timezone
import json
import math
from pathlib import Path
import unittest
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
DAY = date(2026, 4, 21)
CST = timezone(timedelta(hours=-6))
START = datetime(2026, 4, 21, 0, tzinfo=CST)
END = START + timedelta(days=1)


def read(path):
    return json.loads((ROOT / path).read_text())


def instant(text):
    stamp = datetime.fromisoformat(text.replace('Z', '+00:00'))
    if stamp.tzinfo is None:
        raise ValueError('Missing source timezone')
    return stamp


class BirchReplayDataTest(unittest.TestCase):
    def test_archived_reports_match_reviewed_public_sources_for_the_day(self):
        archive = read('public/data/birch-april21-search.json')
        ledger = read('research/birch/reviewed-social.json')
        self.assertEqual((instant(archive['startAt']), instant(archive['endExclusive'])), (START, END))
        self.assertGreaterEqual(instant(archive['checkedAt']), END)
        visible = [r for r in ledger if START <= instant(r['publishedAt']) < END]
        # The frozen archive preserves each publisher's actual time and underlying original.
        fields = ('sourceUrl', 'originalUrl', 'publishedAt', 'scope')
        expected = Counter(tuple(r[k] for k in fields) for r in visible)
        self.assertEqual(expected, Counter(tuple(r[k] for k in fields) for r in archive['reviewed']))
        self.assertTrue(all(n == 1 for n in Counter(r['sourceUrl'] for r in archive['reviewed']).values()))
        for candidate in archive['candidates']:
            self.assertTrue(START <= instant(candidate['publishedAt']) < END)
            self.assertGreaterEqual(instant(candidate['firstSeenAt']), instant(candidate['publishedAt']))

    def test_public_share_timeline_is_minimised_and_tied_to_originals(self):
        history = read('public/data/birch-april21-amplification.json')
        reports = read('public/data/birch-april21-search.json')['reviewed']
        publishers = {r['sourceUrl']: r for r in reports}
        self.assertEqual(history['date'], DAY.isoformat())
        self.assertEqual(set(history), {'date', 'sources', 'shares'})
        source_by_url = {s['originalUrl']: s for s in history['sources']}
        self.assertEqual(len(source_by_url), len(history['sources']))
        for url, source in source_by_url.items():
            self.assertEqual(set(source), {'sourceLabel', 'originalUrl', 'reviewedAt', 'method'})
            self.assertEqual(source['sourceLabel'], publishers[url]['sourceLabel'])
            self.assertGreaterEqual(date.fromisoformat(source['reviewedAt']), DAY)
            self.assertTrue(source['method'].strip())
        minutes = []
        for share in history['shares']:
            self.assertEqual(set(share) - {'context'}, {'originalUrl', 'publishedAt', 'count'})
            url, stamp = share['originalUrl'], instant(share['publishedAt'])
            self.assertIn(url, source_by_url)
            self.assertTrue(START <= stamp < END)
            self.assertEqual((stamp.second, stamp.microsecond), (0, 0))
            self.assertGreaterEqual(stamp, instant(publishers[url]['publishedAt']))
            self.assertIs(type(share['count']), int)
            self.assertGreater(share['count'], 0)
            minutes.append((stamp, url))
        self.assertEqual(minutes, sorted(set(minutes)))

    def test_local_context_stays_on_the_evening_sandbag_request_share(self):
        shares = read('public/data/birch-april21-amplification.json')['shares']
        reports = read('public/data/birch-april21-search.json')['reviewed']
        contextual = [s for s in shares if 'context' in s]
        self.assertEqual(len(contextual), 1)
        share = contextual[0]
        stamp = START + timedelta(hours=21, minutes=35)
        self.assertEqual(instant(share['publishedAt']), stamp)
        parent = next(r for r in reports if r['sourceUrl'] == share['originalUrl'])
        self.assertEqual(parent['hazard'], 'Sandbagging response')
        self.assertEqual(share['count'], 1)
        self.assertEqual(share['context'], 'The sharer described flooding and a busy night in Foam Lake. The affected location was unspecified.')
        self.assertFalse(any(instant(r['publishedAt']) == stamp for r in reports))

    def test_replay_checkpoints_do_not_include_later_public_shares(self):
        history = read('public/data/birch-april21-amplification.json')
        shares = history['shares']
        self.assertEqual(len(history['sources']), 4)
        reports = read('public/data/birch-april21-search.json')['reviewed']
        # Each checkpoint counts every distinct publisher post and visible public copy.
        # The separate canonical count folds in the duplicated Foam Lake caution.
        checkpoints = [(15, 31, 1, 3, 1), (16, 30, 4, 7, 2), (16, 42, 4, 8, 3),
                       (20, 2, 14, 19, 4), (22, 30, 32, 37, 4), (23, 59, 33, 38, 4)]
        for hour, minute, expected_shares, expected_posts, expected_originals in checkpoints:
            cutoff = START + timedelta(hours=hour, minutes=minute)
            reached = [r for r in reports if instant(r['publishedAt']) <= cutoff]
            copies = sum(r['count'] for r in shares if instant(r['publishedAt']) <= cutoff)
            self.assertEqual(copies, expected_shares)
            self.assertEqual(copies + len(reached), expected_posts)
            self.assertEqual(len({r['originalUrl'] for r in reached}), expected_originals)

    def test_water_archive_contains_only_the_station_and_local_day(self):
        gauge = read('public/data/birch-april21-gauge.json')
        self.assertEqual((gauge['station'], gauge['date'], gauge['timezone']),
                         ('05MA011', DAY.isoformat(), 'America/Regina'))
        self.assertEqual(urlparse(gauge['sourceUrl']).hostname, 'wateroffice.ec.gc.ca')
        self.assertIsNone(gauge['firstSeenAt'])
        readings = gauge['readings']
        self.assertEqual([instant(r['at']) for r in readings], [START + timedelta(minutes=5*i) for i in range(288)])
        for r in readings:
            self.assertTrue(all(v is None or math.isfinite(v) for v in (r['flow'], r['level'])))
        at_review = [r for r in readings if instant(r['at']) <= START + timedelta(hours=16, minutes=30)]
        self.assertEqual(at_review[-1]['flow'], 56.4)
        self.assertLess(max(r['flow'] for r in at_review if r['flow'] is not None),
                        max(r['flow'] for r in readings if r['flow'] is not None))
