import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from birch_municipal_facebook import get_cards
from search_birch_social import linked_post_url


def card(post, caption, kind='photo', author='town-of-foam-lake'):
    return f'''<div class="cff-item cff-{kind}-post author-{author}">
      <p class="cff-date">3 weeks ago</p>
      <span class="cff-text">{caption}</span>
      <a class="cff-viewpost-facebook" href="https://www.facebook.com/photo.php?fbid={post}&amp;extra=tracking">View</a>
      <a href="https://www.facebook.com/photo/?fbid=999" class="cff-share-link">Share</a>
    </div>'''


def feed(*cards):
    return ('<div class="cff-posts-wrap">' + ''.join(cards) + '</div>').encode()


class MunicipalFacebookTest(unittest.TestCase):
    def test_only_relevant_municipal_originals_are_offered_for_review(self):
        relevant = card(101, 'Creek <span>water</span> has risen at the bridge')
        sparse = card(102, '', 'video')
        unrelated = card(103, 'Come along for our next municipal budget information evening')
        weekly = card(104, 'Short update', 'status')
        foreign = card(105, 'Flooding', author='another-publisher')
        html = card(106, 'Flooding').encode() + feed(relevant, sparse, unrelated, weekly, foreign, relevant)
        checked, leads = get_cards(html, linked_post_url)
        self.assertEqual(checked, 4)
        self.assertEqual([row['postUrl'] for row in leads], ['https://www.facebook.com/photo/?fbid=101',
                                                            'https://www.facebook.com/photo/?fbid=102'])
        self.assertTrue(all(set(row) == {'postUrl', 'reason'} for row in leads))
        self.assertNotIn('has risen at the bridge', str(leads))
        self.assertIn('little caption', leads[1]['reason'])

    def test_missing_widget_and_broken_permalinks_are_unavailable(self):
        for html in (b'<body></body>', feed(), feed(card('invalid', 'Flooding'))):
            with self.subTest(html=html), self.assertRaises(ValueError):
                get_cards(html, linked_post_url)
        self.assertEqual(get_cards(feed(card(107, 'Tax notice and fall assessment published today')), linked_post_url),
                         (1, []))
