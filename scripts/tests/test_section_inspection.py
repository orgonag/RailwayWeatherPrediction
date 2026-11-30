"""Keep section-scale inspection decisions separate from crossing-specific alerts."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build_crossing_comparison as replay

BEGIN = replay.stamp('2018-03-02T06:00:00Z')
END = BEGIN + 48 * replay.HOUR


def article(key, hour, channel='WSA'):
    return {'label': key, 'detail': 'Test publication', 'at': replay.iso(BEGIN + hour * replay.HOUR),
            'platform': channel, 'url': f'https://example.org/{key}'}


def classification(key, kind, watch, **extra):
    return {'key': key, 'footprint': 'Example watershed', 'affected': ['Example reach'],
            'kind': kind, 'watch': watch, 'waterExplicit': kind == 'local', **extra}


def run_review(items, sources):
    return replay.section_watch({'label': 'Example', 'scope': 'Example section', 'items': items},
                                sources, BEGIN, END)


class SectionInspectionTests(unittest.TestCase):
    def test_only_an_eligible_water_threat_triggers_and_posts_keep_their_own_time(self):
        bulletin = article('advisory', 4)
        post = article('post', 5, 'X') | {'canonicalUrl': bulletin['url']}
        road = article('roads', 8, 'Facebook')
        sources = {'old': article('old', -4), 'future': article('future', 48),
                   'outlook': article('outlook', 1), 'advisory': bulletin, 'post': post, 'roads': road}
        items = [classification('old', 'advisory', True), classification('future', 'local', True),
                 classification('roads', 'local', True), classification('outlook', 'outlook', False),
                 classification('post', 'advisory', True), classification('advisory', 'advisory', True)]
        result = run_review(items, sources)
        self.assertEqual(len(result['events']), 4)
        self.assertEqual(result['firstRegional']['at'], sources['outlook']['at'])
        self.assertEqual(result['firstPublic']['at'], bulletin['at'])
        self.assertEqual(result['firstSocial']['at'], post['at'])
        self.assertEqual(result['firstLocal']['at'], road['at'])
        self.assertEqual(result['firstPublic']['canonicalUrl'], result['firstSocial']['canonicalUrl'])
        with self.assertRaises(ValueError):
            run_review([classification('outlook', 'outlook', True)], sources)

    def test_local_closure_depends_on_preexisting_mapped_water_advisory(self):
        sources = {'map': article('map', 4), 'closures': article('closures', 6, 'Facebook'),
                   'water': article('water', 8, 'Facebook')}
        items = [classification('closures', 'local', True, requiresAdvisory='map', waterExplicit=False),
                 classification('map', 'advisory', True), classification('water', 'local', True)]
        result = run_review(items, sources)
        self.assertEqual(result['firstLocal']['sourceKey'], 'closures')
        self.assertTrue(result['firstLocal']['watch'])
        self.assertEqual(result['firstLocalWater']['sourceKey'], 'water')
        sources['map'] = article('map', 7)
        self.assertFalse(run_review(items, sources)['firstLocal']['watch'])

    def test_first_public_uses_the_version_that_could_be_matched_to_this_area(self):
        source = article('water', 3)
        updated = replay.iso(BEGIN + 10 * replay.HOUR)
        source['revisions'] = [{'publishedAt': updated, 'summary': 'Study area is now named.'}]
        items = [classification('water', 'advisory', True, revisionAt=updated)]
        event = run_review(items, {'water': source})['firstPublic']
        self.assertEqual((event['at'], event['detail']), (updated, 'Study area is now named.'))
        with self.assertRaisesRegex(ValueError, 'Unverified'):
            run_review([dict(items[0], revisionAt=replay.iso(BEGIN))], {'water': source})
        self.assertIsNone(run_review([], {})['firstPublic'])

    def test_first_combined_watch_selects_the_earlier_source_and_keeps_unknown_gain(self):
        gauge = BEGIN + 6 * replay.HOUR
        early, same, late = [article('signal', h) for h in [1, 6, 7]]
        for public, channel, gain in [(early, 'public', 300), (same, 'both', 0), (late, 'gauge', 0),
                                      (None, 'gauge', 0)]:
            result = replay.section_scenario('flagged', gauge, public)
            self.assertEqual((result['combinedSource'], result['gainMinutes']), (channel, gain))
        public_only = replay.section_scenario('no-flag', None, early)
        self.assertEqual((public_only['combinedAt'], public_only['gainMinutes']), (early['at'], None))
        uncertain = replay.section_scenario('incomplete', None, early)
        self.assertEqual((uncertain['combinedStatus'], uncertain['combinedAt'], uncertain['gainMinutes']),
                         ('incomplete', early['at'], None))
