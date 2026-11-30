import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import search_birch_social as search

UTC = timezone.utc
START = datetime(2030, 1, 2, 6, tzinfo=UTC)
END = START + timedelta(days=1)
NOW = END + timedelta(days=4)
STAMP = search.iso(START)
FACEBOOK = 'https://www.facebook.com/sample-municipality/posts/exampleOriginal'
REVIEWED = {
    'sourceId': 'facebook-pages', 'sourceLabel': 'Example bulletin', 'sourceUrl': FACEBOOK,
    'originalUrl': FACEBOOK, 'publishedAt': STAMP, 'observedAt': None, 'scope': 'area',
    'areaId': 'sample-jurisdiction', 'location': 'Example District', 'hazard': 'Road flooding',
    'summary': 'Water crossed a road in the district.', 'reviewedAt': '2030-01-07',
    'evidenceMethod': 'Publication time and text checked on original public bulletin.',
}


def empty(endpoint, params, token=None):
    if 'searchPosts' in endpoint:
        return {'posts': []}
    if 'listRecords' in endpoint:
        return {'records': []}
    if '/wp-json/' in endpoint:
        return []
    raise AssertionError('Unexpected provider request')


def discovery(get=empty, env=None, now=NOW, **kwargs):
    return search.discover(START, END, now=now, env=env or {}, rows=[REVIEWED], get=get, **kwargs)


class DiscoveryTests(unittest.TestCase):
    def test_coverage_is_separate_from_reviewed_municipal_evidence(self):
        result = discovery()
        statuses = {s['id']: s for s in result['sources']}
        self.assertEqual(statuses['facebook-pages']['status'], 'not-configured')
        self.assertIsNone(statuses['x-search']['scanned'])
        self.assertEqual(statuses['waterportal-archive']['scanned'], 0)
        self.assertEqual(result['reviewed'][0]['areaId'], 'sample-jurisdiction')
        self.assertIsNone(result['reviewed'][0]['observedAt'])
        self.assertNotIn('sceneCoordinates', result['reviewed'][0])

    def test_x_passes_archive_filter_half_open_window_and_deduplicate(self):
        calls = []
        def get(endpoint, params, token=None):
            if 'api.x.com' not in endpoint:
                return empty(endpoint, params)
            calls.append((endpoint, dict(params)))
            row = {'id': '80001', 'text': 'Water across the highway', 'created_at': STAMP,
                   'geo': {'place_id': 'sample'}, 'attachments': {'media_keys': ['media']}}
            excluded = {**row, 'id': '80002', 'created_at': search.iso(END)}
            page = {'data': [row, excluded], 'meta': {'result_count': 2},
                    'includes': {'places': [{'id': 'sample', 'full_name': 'Sample Municipality',
                                             'geo': {'bbox': [-100, 50, -99, 51]}}]}}
            if 'next_token' not in params:
                page['meta']['next_token'] = 'next-page'
            return page
        env = {'RWP_X_SEARCH_ENABLED': 'true', 'RWP_X_BEARER_TOKEN': 'fixture'}
        result = discovery(get, env, archive=True)
        self.assertEqual(len(calls), len(search.X_QUERIES) * 2)
        self.assertTrue(all(c[0].endswith('/search/all') for c in calls))
        self.assertEqual(result['candidates'], [{'sourceId': 'x-search', 'sourceUrl': 'https://x.com/i/status/80001',
                        'publishedAt': STAMP, 'firstSeenAt': search.iso(NOW),
                        'reason': 'Water-related wording; verify the reported location and conditions',
                        'postPlace': 'Sample Municipality', 'postBounds': [-100, 50, -99, 51]}])
        self.assertNotIn('sceneCoordinates', result['candidates'][0])

    def test_x_does_not_run_with_secret_alone_and_errors_never_disclose_urls(self):
        result = discovery(env={'RWP_X_BEARER_TOKEN': 'fixture'})
        self.assertEqual(result['sources'][0]['status'], 'not-configured')
        def fail(endpoint, params, token=None):
            if 'api.x.com' in endpoint:
                raise HTTPError('https://example.test/?private=fixture', 429, 'private text', None, None)
            return empty(endpoint, params)
        failed = discovery(fail, {'RWP_X_BEARER_TOKEN': 'fixture', 'RWP_X_SEARCH_ENABLED': 'true'})
        self.assertEqual(failed['sources'][0]['detail'], 'HTTP 429')
        self.assertNotIn('private', str(failed))
        self.assertEqual(failed['reviewed'], result['reviewed'])

    def test_x_cap_or_midpage_failure_retains_known_candidates_and_is_partial(self):
        env = {'RWP_X_SEARCH_ENABLED': 'true', 'RWP_X_BEARER_TOKEN': 'fixture'}
        def get(endpoint, params, token=None):
            if 'api.x.com' not in endpoint:
                return empty(endpoint, params)
            if 'next_token' in params:
                raise TimeoutError()
            return {'data': [{'id': '81000', 'text': 'Flooding', 'created_at': STAMP}],
                    'meta': {'next_token': 'page-two', 'result_count': 1}}
        capped = discovery(get, env, limit=1)
        self.assertEqual(capped['sources'][0]['status'], 'partial')
        self.assertNotIn('coveredThrough', capped['sources'][0])
        failed = discovery(get, env, previous=capped, now=NOW + timedelta(minutes=5))
        self.assertEqual(failed['sources'][0]['detail'], 'Request timed out')
        self.assertEqual(failed['candidates'][0]['firstSeenAt'], search.iso(NOW))

    def test_facebook_image_only_posts_keep_public_original_no_attachment_url(self):
        calls = []
        def get(endpoint, params, token=None):
            if 'graph.facebook.com' not in endpoint:
                return empty(endpoint, params)
            calls.append((endpoint, dict(params)))
            row = {'id': '17_100', 'created_time': STAMP, 'permalink_url': FACEBOOK + '?fbclid=secret-marker',
                   'from': {'id': '17'}, 'privacy': {'value': 'EVERYONE'}, 'is_published': True,
                   'attachments': {'data': [{'media_type': 'photo', 'url': 'https://example.test/secret-marker'}]}}
            if 'after' in params:
                return {'data': []}
            return {'data': [row, {**row, 'from': {'id': '42'}}, {**row, 'privacy': {'value': 'CUSTOM'}}],
                    'paging': {'next': 'https://untrusted.test/secret-marker', 'cursors': {'after': 'cursor'}}}
        env = {'RWP_FACEBOOK_PAGE_TOKEN': 'fixture', 'RWP_FACEBOOK_PAGE_IDS': '17'}
        result = search.discover(START, END, now=NOW, env=env, rows=[], get=get)
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0][0], calls[1][0])
        self.assertEqual(calls[1][1]['after'], 'cursor')
        self.assertEqual(len(result['candidates']), 1)
        self.assertEqual(result['candidates'][0]['sourceUrl'], FACEBOOK)
        self.assertIn('image', result['candidates'][0]['reason'])
        self.assertNotIn('secret-marker', str(result))
        self.assertEqual(discovery(get, env)['candidates'], [])

    def test_native_search_links_span_saskatchewan_evening_and_duplicate_shares_keep_source_times(self):
        links = search.manual_searches(START, END)
        from urllib.parse import parse_qs, urlsplit
        query = parse_qs(urlsplit(links[0]['url']).query)['q'][0]
        self.assertIn('since:2030-01-02 until:2030-01-04', query)
        share = {**REVIEWED, 'sourceUrl': 'https://www.facebook.com/municipal-relay/posts/anotherOriginal',
                 'publishedAt': search.iso(START + timedelta(hours=1))}
        records = list(search.reviewed_links([REVIEWED, share]))
        self.assertEqual(len(records), 2)
        self.assertEqual(records[0]['originalUrl'], records[1]['originalUrl'])
        self.assertNotEqual(records[0]['publishedAt'], records[1]['publishedAt'])
        cross_platform = {**share, 'sourceId': 'x-search', 'sourceUrl': 'https://x.com/i/status/7012',
                          'originalSourceId': 'facebook-pages'}
        records = list(search.reviewed_links([REVIEWED, cross_platform]))
        self.assertEqual(records[0]['originalUrl'], records[1]['originalUrl'])
        with self.assertRaises(ValueError):
            list(search.reviewed_links([REVIEWED, REVIEWED]))

    def test_bad_scheme_host_review_and_unknown_scene(self):
        for url in ('https://www.facebook.com.evil.test/fake', 'https://user@facebook.com/reel/id',
                    'https://www.facebook.com/login/', 'javascript://facebook.com/posts/id'):
            with self.assertRaises(ValueError):
                list(search.reviewed_links([{**REVIEWED, 'sourceUrl': url}]))
        fb = 'https://www.facebook.com/permalink.php?story_fbid=pfbidSample&id=100&fbclid=omit'
        self.assertEqual(search.source_url(fb, 'facebook-pages'), fb.split('&fbclid')[0])
        for extra in ({'scope': 'located'}, {'scope': 'crossing'}, {'assetId': 'sample'},
                      {'sceneCoordinates': [float('nan'), 1]}):
            with self.assertRaises(ValueError):
                list(search.reviewed_links([{**REVIEWED, **extra}]))

    def test_incremental_x_begins_near_previous_success_and_keeps_older_items(self):
        queries = []
        env = {'RWP_X_SEARCH_ENABLED': 'true', 'RWP_X_BEARER_TOKEN': 'fixture'}
        def get(endpoint, params, token=None):
            if 'api.x.com' not in endpoint:
                return empty(endpoint, params)
            queries.append(dict(params))
            rows = [{'id': '90001', 'text': 'High water at the road', 'created_at': STAMP}] if len(queries) == 1 else []
            return {'data': rows, 'meta': {'result_count': len(rows)}}
        first = search.discover(START, END, now=END, get=get, env=env, rows=[])
        queries.clear()
        second = search.discover(START, END + timedelta(hours=1), now=END + timedelta(hours=1),
                                 get=get, env=env, rows=[], previous=first)
        self.assertGreater(queries[0]['start_time'], STAMP)
        self.assertEqual(first['candidates'][0]['firstSeenAt'], second['candidates'][0]['firstSeenAt'])
        self.assertGreater(second['sources'][0]['coveredThrough'], first['sources'][0]['coveredThrough'])

    def test_free_repo_and_publisher_keep_only_local_window_originals(self):
        calls = []
        def get(endpoint, params, token=None):
            if 'listRecords' in endpoint:
                calls.append(dict(params))
                row = {'uri': 'at://did:plc:sample/app.bsky.feed.post/test', 'value':
                       {'createdAt': STAMP, 'text': 'Runoff in Elfros'}}
                return {'records': [row, {**row, 'value': {'createdAt': STAMP, 'reply': {'parent': 'reference'}}},
                                    {**row, 'value': {'createdAt': search.iso(END), 'text': 'Flood in Elfros'}}]}
            if 'wp-json' in endpoint:
                return [{'date_gmt': STAMP.rstrip('Z'), 'title': {'rendered': 'Grid road'},
                         'content': {'rendered': 'Water across the road'}, 'link': 'https://foamlake.com/example-notice/'}]
            return empty(endpoint, params)
        result = discovery(get)
        self.assertEqual({c['sourceId'] for c in result['candidates']}, {'waterportal-archive', 'foam-lake'})
        self.assertEqual(next(s['scanned'] for s in result['sources'] if s['id'] == 'waterportal-archive'), 1)
        self.assertEqual(calls[0]['cursor'], search.tid_before(END + timedelta(days=1)))

    def test_regional_publisher_forecast_is_a_lead_and_never_becomes_a_reviewed_report(self):
        def get(endpoint, params, token=None):
            if 'ccgazette.ca' in endpoint:
                return [{'date_gmt': STAMP.rstrip('Z'), 'title': {'rendered': 'Runoff forecast'},
                         'content': {'rendered': 'Conditions around Wynyard should be monitored'},
                         'link': 'https://ccgazette.ca/example/forecast/'}]
            return empty(endpoint, params)
        result = discovery(get)
        self.assertEqual(result['candidates'][0]['sourceId'], 'regional-press')
        self.assertIn('outlook', result['candidates'][0]['reason'])
        self.assertEqual(result['reviewed'], [REVIEWED])

    def test_publisher_links_preserve_citations_without_inventing_social_publication_times(self):
        article_time = search.iso(START + timedelta(hours=3))
        html = """Runoff around Wynyard.
          <a href="https://twitter.com/sample/status/81000/photo/1?ref=omit">Photo</a>
          <iframe src="https://platform.twitter.com/embed/Tweet.html?id=81000"></iframe>
          <iframe src="https://www.facebook.com/plugins/post.php?href=https%3A%2F%2Fm.facebook.com%2Fgroups%2F22%2Fposts%2F51000%2F"></iframe>
          <div class="fb-post" data-href="https://facebook.com/groups/22/posts/51000?fbclid=omit"></div>
          <blockquote cite="https://www.facebook.com/photo?fbid=20001&amp;set=omit">Photo</blockquote>
          <a href="https://www.facebook.com/example/photos/a.123/20001">Same photo</a>
          <a href="https://www.facebook.com/sharer/sharer.php?u=https://example.test">Share</a>
          <a href="https://x.com/intent/tweet?url=https://example.test">Share</a>
          <a href="https://facebook.com/sample-municipality">Profile</a>
          <a href="https://x.com.example.test/sample/status/84000">Lookalike</a>
          <a href="https://facebook.com/groups/22/posts/52000?comment_id=321">Comment</a>
          <a href="https://facebook.com@untrusted.test/example/posts/444">Wrong host</a>
          <a href="https://[bad">Malformed</a>
          <script>https://x.com/sample/status/83000</script>"""
        def get(endpoint, params, token=None):
            if '/wp-json/' in endpoint:
                base = endpoint.split('/wp-json/')[0]
                return [{'date_gmt': article_time.rstrip('Z'), 'title': {'rendered': 'Water news'},
                         'content': {'rendered': html}, 'link': base + '/example-report/'}]
            return empty(endpoint, params)
        result = discovery(get)
        posts = {p['postUrl']: p for p in result['linkedPosts']}
        self.assertEqual(set(posts), {'https://x.com/i/status/81000', 'https://www.facebook.com/photo/?fbid=20001',
                                      'https://www.facebook.com/groups/22/posts/51000'})
        for url, post in posts.items():
            self.assertEqual(post['platform'], 'x' if 'x.com/' in url else 'facebook')
            self.assertIsNone(post['publishedAt'])
            self.assertEqual(post['citations'], [
                {'articleUrl': domain + '/example-report/', 'publisherId': src,
                 'articlePublishedAt': article_time, 'firstSeenAt': search.iso(NOW)}
                for domain, src in [('https://ccgazette.ca', 'regional-press'), ('https://foamlake.com', 'foam-lake'),
                                    ('https://wsask.ca', 'wsa-archive')]])
        self.assertEqual(result['reviewed'], [REVIEWED])
        self.assertFalse(any(p['sourceUrl'] in posts or '_linkedPostUrls' in p for p in result['candidates']))
        verified = {**REVIEWED, 'sourceUrl': 'https://facebook.com/groups/22/posts/51000/',
                    'originalUrl': 'https://facebook.com/groups/22/posts/51000/'}
        excluded = search.discover(START, END, now=NOW, env={}, rows=[verified], get=get)
        self.assertEqual(len(excluded['linkedPosts']), 2)

    def test_linked_sources_survive_publisher_failure_and_expire_with_the_citation(self):
        def get(endpoint, params, token=None):
            if 'foamlake.com/' in endpoint:
                return [{'date_gmt': STAMP.rstrip('Z'), 'link': 'https://foamlake.com/road/',
                         'title': {'rendered': 'Road runoff'},
                         'content': {'rendered': '<a href="https://x.com/sample/status/80002">Image</a>'}}]
            return empty(endpoint, params)
        def failed(endpoint, params, token=None):
            if 'foamlake.com/' in endpoint:
                raise TimeoutError()
            return empty(endpoint, params)
        first = discovery(get)
        retry = discovery(failed, previous=first, now=NOW+timedelta(hours=1))
        self.assertEqual(first['linkedPosts'], retry['linkedPosts'])
        expired = search.discover(START+timedelta(days=1), END+timedelta(days=1), now=NOW+timedelta(days=1),
                                  rows=[], env={}, previous=retry, get=failed)
        self.assertEqual(expired['linkedPosts'], [])
        self.assertEqual(discovery(empty, previous=retry)['linkedPosts'], [])

    def test_wsa_high_flow_bulletin_needs_a_relevant_area_and_is_a_regional_lead(self):
        def get(endpoint, params, token=None):
            if 'wsask.ca/wp-json/' in endpoint:
                row = {'date_gmt': STAMP.rstrip('Z'), 'title': {'rendered': 'High-flow advisory'},
                       'content': {'rendered': 'From the north towards Yorkton.'}, 'link': 'https://wsask.ca/example/'}
                return [row, {**row, 'link': 'https://wsask.ca/unrelated/', 'content': {'rendered': 'Elsewhere.'}}]
            return empty(endpoint, params)
        result = discovery(get)
        self.assertEqual([p['sourceId'] for p in result['candidates']], ['wsa-archive'])
        self.assertIn('wider region', result['candidates'][0]['reason'])
        self.assertNotIn('mentionedPlace', result['candidates'][0])
        self.assertEqual(result['reviewed'], [REVIEWED])

    def test_quiet_denied_and_incomplete_are_distinct(self):
        def get(endpoint, params, token=None):
            if 'searchPosts' in endpoint:
                raise HTTPError('https://example.test', 403, 'denied', None, None)
            return empty(endpoint, params)
        result = discovery(get)
        s = {s['id']: s for s in result['sources']}
        self.assertEqual((s['bluesky-search']['status'], s['bluesky-search']['scanned']), ('unavailable', None))
        self.assertEqual((s['foam-lake']['status'], s['foam-lake']['scanned']), ('ok', 0))
        self.assertEqual((s['x-search']['status'], s['x-search']['scanned']), ('not-configured', None))

if __name__ == '__main__':
    unittest.main()
