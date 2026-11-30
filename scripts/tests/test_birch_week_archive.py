import contextlib
import io
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import search_birch_social as search


class WeekSearchTest(unittest.TestCase):
    def test_inclusive_local_dates_and_explicit_unavailable_x(self):
        def blank_source(endpoint, params, token=None):
            if 'searchPosts' in endpoint:
                return {'posts': []}
            if 'listRecords' in endpoint:
                return {'records': []}
            return []

        run_discovery = search.discover
        def offline_discovery(*args, **kwargs):
            return run_discovery(*args, get=blank_source, **kwargs)

        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / 'result.json'
            args = ['search', '--day', '2020-01-05', '--through', '2020-01-11', '--output', str(target)]
            with patch.dict('os.environ', {}, clear=True), patch.object(search, 'read_ledger', return_value=[]), \
                    patch.object(search, 'discover', side_effect=offline_discovery), contextlib.redirect_stdout(io.StringIO()):
                with patch.object(sys, 'argv', args):
                    self.assertEqual(search.main(), 0)
                result = json.loads(target.read_text())
                self.assertEqual((result['startAt'], result['endExclusive']), ('2020-01-05T06:00:00Z', '2020-01-12T06:00:00Z'))
                self.assertEqual(result['municipalFacebook']['status'], 'snapshot-only')
                with patch.object(sys, 'argv', args + ['--with-x']):
                    self.assertEqual(search.main(), 1)

    def test_rotating_municipal_cards_keep_their_observation_dates(self):
        now = datetime(2030, 7, 15, 6, tzinfo=timezone.utc)
        url = 'https://www.facebook.com/sampletown/posts/pfbidExampleFlood'
        note = {'postUrl': url, 'reason': 'Water notice'}
        with patch('birch_municipal_facebook.get_cards', return_value=(4, [note])):
            first = search.municipal_facebook(now-timedelta(days=7), now, get=lambda _: b'')
            later = search.municipal_facebook(now-timedelta(days=6), now+timedelta(days=1), first, get=lambda _: b'')
        self.assertEqual(first['scanned'], 4)
        self.assertEqual(later['posts'][0]['firstSeenAt'], search.iso(now))
        self.assertEqual(later['posts'][0]['lastSeenAt'], search.iso(now+timedelta(days=1)))
        def unavailable(url):
            raise ValueError('No feed')
        failed = search.municipal_facebook(now, now+timedelta(days=7), later, get=unavailable)
        self.assertEqual((failed['status'], failed['posts']), ('unavailable', later['posts']))
        expired = search.municipal_facebook(now+timedelta(days=2), now+timedelta(days=9), failed, get=unavailable)
        self.assertEqual(expired['posts'], [])
