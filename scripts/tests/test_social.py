import sys
import unittest
import json
import ssl
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError, URLError

sys.path.insert(0, str(Path(__file__).parents[1]))
import refresh_social as social

NOW = datetime(2030, 5, 10, 12, tzinfo=timezone.utc)
YT = "https://www.youtube.com/watch?v=example1234"
BS = "https://bsky.app/profile/example.test/post/abc123"
SOURCE = "regional-video"


def item(text, url=YT, reference=YT, published=NOW):
    return (url, social.iso(published), text, reference)


def run(previous=None, video=(), relay=(), community=(), notices=(), now=NOW):
    def source(value):
        if isinstance(value, Exception):
            raise value
        return value
    return social.collect(previous or {}, now, {
        SOURCE: lambda: source(video), "community-posts": lambda: source(community), "water-news": lambda: source(relay),
        "public-notices": lambda: source(notices)})


class CollectorTests(unittest.TestCase):
    def setUp(self):
        places = patch.object(social, "PLACES", ("Example Creek", "Sample Junction"))
        places.start()
        self.addCleanup(places.stop)
        self.text = "Water over the road by Example Creek, Saskatchewan."

    def test_region_place_hazard_and_publication_window(self):
        data = run(video=[
            item(self.text),
            item("High water elsewhere in Saskatchewan"),
            item("Lovely fall colours at Example Creek, Saskatchewan"),
            item("Flooding at Example Creek in another province"),
            item(self.text, url="old", published=NOW - timedelta(days=8)),
            item(self.text, url="later", published=NOW + timedelta(days=1)),
        ])
        self.assertEqual(len(data["reports"]), 1)
        report = data["reports"][0]
        self.assertEqual(report["location"], "Example Creek")
        self.assertEqual(report["hazard"], "Water over a road")
        self.assertEqual(report["firstSeenAt"], social.iso(NOW))
        self.assertIsNone(report["observedAt"])
        self.assertNotIn(self.text, str(data))

    def test_same_reference_groups_reposts_and_independent_items_survive(self):
        data = run(video=[item(self.text)], relay=[
            item(self.text, url=BS, reference="https://youtu.be/example1234?si=test"),
            item(self.text, url=BS + "b", reference=BS + "b"),
        ])
        self.assertEqual(sorted(len(r["mentions"]) for r in data["reports"]), [1, 2])
        grouped = next(r for r in data["reports"] if len(r["mentions"]) == 2)
        self.assertEqual({m["sourceUrl"] for m in grouped["mentions"]}, {YT, BS})

    def test_local_context_negation_and_distinct_clauses(self):
        # Exercise real matcher labels via configuration, without attributing statements to people.
        with patch.object(social, "PLACES", ("Wishart", "Birch Creek")):
            self.assertEqual(social.match_item("Plugged culvert by Wishart", "community-posts"), ("Wishart", "Culvert blockage"))
            self.assertIsNone(social.match_item("Plugged culvert by Wishart", "water-news"))
            self.assertIsNone(social.match_item("Birch Creek flooding", "community-posts"))
            for phrase in ("no flooding", "no signs of flooding", "isn’t flooded", "flooding ruled out"):
                self.assertIsNone(social.match_item("Wishart " + phrase, "community-posts"))
            self.assertIsNone(social.match_item("Wishart is dry. Flooding at Another Place", "community-posts"))

    def test_publisher_json_uses_utc_publication_and_minimal_metadata(self):
        entry = {"link":"https://wsask.ca/example-notice/", "date_gmt":"2030-05-10T07:43:12",
                 "title":{"rendered":"Example &amp; sample"}, "excerpt":{"rendered":"<p>High water at Example Creek, SK.</p>"}}
        records = social.notice_items(lambda url: json.dumps([entry]).encode())
        self.assertEqual(records[0][1], "2030-05-10T07:43:12Z")
        self.assertIn("Example & sample", records[0][2])
        self.assertEqual(records[0][0], records[0][3])

    def test_publisher_rss_fallback_and_safe_error_reporting(self):
        rss = b'''<rss><channel><title>Water Security Agency</title><item><link>https://wsask.ca/example/</link>
        <title>Example</title><description>Water over road</description>
        <pubDate>Fri, 10 May 2030 12:00:00 +0000</pubDate></item></channel></rss>'''
        records = social.notice_items(lambda url: b"bad json" if "wp-json" in url else rss)
        self.assertEqual(records[0][:2], ("https://wsask.ca/example/", "2030-05-10T12:00:00Z"))
        with self.assertRaisesRegex(social.NoticeUnavailable, "Invalid JSON response; RSS: Invalid XML response"):
            social.notice_items(lambda url: b"untrusted private-looking feed text")

    def test_access_denials_and_tls_failure_stop_without_second_request(self):
        for error in [HTTPError("https://example.test",403,"forbidden",None,None),
                      HTTPError("https://example.test",429,"limited",None,None),
                      URLError(ssl.SSLCertVerificationError())]:
            calls = []
            def fail(url):
                calls.append(url)
                raise error
            with self.assertRaises(social.NoticeUnavailable):
                social.notice_items(fail)
            self.assertEqual(len(calls), 1)
            if isinstance(error, HTTPError):
                error.close()
        with self.assertRaisesRegex(social.PublisherRestriction, "access challenge"):
            social.notice_items(lambda url: b"<!doctype html><html>Checking your browser...</html>")

    def test_unchanged_retains_first_seen_but_changed_claim_gets_new_time(self):
        then = NOW + timedelta(hours=3)
        first = run(video=[item(self.text)])
        repeated = run(first, video=[item(self.text)], now=then)
        self.assertEqual(repeated["reports"][0]["firstSeenAt"], social.iso(NOW))
        changed = run(first, video=[item("Ice jam by Sample Junction, SK")], now=then)
        self.assertEqual(changed["reports"][0]["firstSeenAt"], social.iso(then))
        self.assertEqual(changed["reports"][0]["location"], "Sample Junction")
        removed = run(first, video=[item("Boat at Sample Junction, SK")], now=then)
        self.assertEqual(removed["reports"], [])

    def test_unlisted_and_outage_are_different(self):
        first = run(video=[item(self.text)])
        later = NOW + timedelta(days=1)
        removed = run(first, now=later)
        self.assertEqual(removed["reports"], [])
        expired = run(first, video=OSError(), now=later + timedelta(days=7))
        self.assertEqual(expired["reports"], [])
        outage = run(first, video=OSError(), relay=OSError(), community=OSError(), notices=OSError(), now=later)
        self.assertEqual(outage["reports"], first["reports"])
        self.assertEqual(outage["lastSuccessAt"], social.iso(NOW))
        self.assertEqual(outage["checkedAt"], social.iso(later))
        self.assertTrue(all(s["status"] == "unavailable" for s in outage["sources"]))

    def test_feed_identity_and_publication_distinct_from_edit(self):
        channel = "UCexample"
        xml = b'''<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015">
        <yt:channelId>example</yt:channelId><entry><yt:channelId>UCexample</yt:channelId>
        <yt:videoId>example1234</yt:videoId><published>2030-05-01T12:00:00Z</published>
        <updated>2030-05-10T12:00:00Z</updated><title>Example</title></entry></feed>'''
        with patch.object(social, "CHANNEL", channel):
            records = social.youtube_items(lambda url: xml)
            self.assertEqual(records[0][1], "2030-05-01T12:00:00Z")
            with self.assertRaises(ValueError):
                social.youtube_items(lambda url: b"<html/>")

    def test_bluesky_reposts_are_excluded(self):
        import json
        with patch.object(social, "ACTOR", "example.test"):
            post = {"uri": "at://did:plc:example/app.bsky.feed.post/abc", "author": {"handle": "example.test"},
                    "record": {"createdAt": social.iso(NOW), "text": self.text}}
            payload = {"feed": [{"post": post}, {"post": post, "reason": {"$type": "test#repost"}}]}
            items = social.bsky_items(lambda url: json.dumps(payload), NOW - social.WINDOW)
        self.assertEqual(len(items), 1)

    def test_community_filter_skips_moderated_items_and_personal_metadata(self):
        import json
        post = {"uri": "at://did:plc:example/app.bsky.feed.post/abc", "author": {"handle": "sample.test"},
                "record": {"createdAt": social.iso(NOW), "text": self.text}, "indexedAt": social.iso(NOW)}
        payload = {"feed": [{"post": post}, {"post": {**post, "labels": [{"val": "!no-unauthenticated"}]}}]}
        items = social.bsky_items(lambda url: json.dumps(payload), NOW - social.WINDOW, community=True)
        self.assertEqual(len(items), 1)
        self.assertNotIn("sample.test", items[0][0])


if __name__ == "__main__":
    unittest.main()
