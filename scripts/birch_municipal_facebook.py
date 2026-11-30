"""Review links republished in the Town of Foam Lake's public homepage widget."""
from html.parser import HTMLParser
import re


WATER_WORDS = re.compile(r'\b(?:water|flood\w*|run[ -]?off|wash(?:outs?|ed[ -]?out)|creeks?|'
                         r'sandbag\w*|culverts?|ice[ -]?jams?|overtopp\w*|high[ -]flows?)\b', re.I)


class MunicipalCards(HTMLParser):
    def __init__(self, canonicalize_url):
        super().__init__()
        self.canonicalize_url = canonicalize_url
        self.div_depth = self.span_depth = 0
        self.feed_depth = self.card_depth = self.caption_depth = None
        self.checked = set()
        self.matches = {}

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = set((attrs.get('class') or '').split())
        if tag == 'div':
            self.div_depth += 1
            if 'cff-posts-wrap' in classes and self.feed_depth is None:
                self.feed_depth = self.div_depth
            elif (self.feed_depth is not None and self.card_depth is None
                  and {'cff-item', 'author-town-of-foam-lake'} <= classes):
                self.card_depth = self.div_depth
                self.url = None
                self.media = bool(classes & {'cff-photo-post', 'cff-video-post', 'cff-album-post'})
                self.caption = []
        elif tag == 'span':
            self.span_depth += 1
            if self.card_depth is not None and 'cff-text' in classes and self.caption_depth is None:
                self.caption_depth = self.span_depth
        elif tag == 'a' and self.card_depth is not None and 'cff-viewpost-facebook' in classes:
            url = self.canonicalize_url(attrs.get('href'))
            if url and url.startswith('https://www.facebook.com/'):
                self.url = url

    def handle_data(self, text):
        if self.caption_depth is not None:
            self.caption.append(text)

    def handle_endtag(self, tag):
        if tag == 'div':
            if self.card_depth == self.div_depth:
                self.finish_card()
                self.card_depth = self.caption_depth = None
            if self.feed_depth == self.div_depth:
                self.feed_depth = None
            self.div_depth = max(0, self.div_depth - 1)
        elif tag == 'span':
            if self.caption_depth == self.span_depth:
                self.caption_depth = None
            self.span_depth = max(0, self.span_depth - 1)

    def finish_card(self):
        if not self.url:
            return
        self.checked.add(self.url)
        text = ' '.join(' '.join(self.caption).split())
        if WATER_WORDS.search(text):
            self.matches[self.url] = 'Town Facebook caption mentions water conditions; check the original date and place'
        elif self.media and len(text.split()) <= 6:
            self.matches.setdefault(self.url, 'Town Facebook media has little caption text; check the image, date and place')


def get_cards(html_bytes, canonicalize_url):
    """Return the number of unique town originals checked and undated links to review."""
    if not isinstance(html_bytes, bytes) or len(html_bytes) > 2_000_000:
        raise ValueError('Invalid municipal Facebook feed size')
    parser = MunicipalCards(canonicalize_url)
    parser.feed(html_bytes.decode('utf-8'))
    parser.close()
    if not parser.checked:
        raise ValueError('The municipal website has no readable town Facebook cards')
    return len(parser.checked), [{'postUrl': url, 'reason': reason} for url, reason in parser.matches.items()]
