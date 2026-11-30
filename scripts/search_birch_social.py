"""Date-bounded discovery of public sources for the Birch railway section."""

import argparse
import json
import math
import os
import re
from datetime import date, datetime, time, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen

from birch_page_ocr import MAX_PHOTOS, read_photo
from refresh_social import FEED_ERRORS, ROOT, failure_reason, get_bytes, instant, iso, plain_text

UTC = timezone.utc
CST = timezone(timedelta(hours=-6))
LEDGER = ROOT / 'research/birch/reviewed-social.json'
MAX_PAGES = 8
DEFAULT_PAGES = 2
LABELS = {
    'x-search': 'X public post search',
    'facebook-pages': 'Authorized Facebook Pages',
    'bluesky-search': 'Public Bluesky place search',
    'waterportal-archive': 'Public WaterPortal author archive',
    'foam-lake': 'Town of Foam Lake public bulletin archive',
    'regional-press': 'Clark’s Crossing Gazette regional coverage',
    'wsa-archive': 'Saskatchewan Water Security Agency bulletin archive',
    'reviewed-links': 'Reviewed public originals',
}
ALLOWED_HOSTS = {
    'x-search': {'x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'},
    'facebook-pages': {'www.facebook.com', 'facebook.com', 'm.facebook.com'},
    'bluesky-search': {'bsky.app'},
    'waterportal-archive': {'bsky.app'},
    'foam-lake': {'foamlake.com', 'www.foamlake.com'},
    'regional-press': {'ccgazette.ca', 'www.ccgazette.ca'},
    'wsa-archive': {'wsask.ca', 'www.wsask.ca'},
}
PUBLISHER_DOMAINS = {'foam-lake': 'foamlake.com', 'regional-press': 'ccgazette.ca', 'wsa-archive': 'wsask.ca'}
# Wide discovery terms include adjacent communities and road aliases on purpose.
# Search hits and platform geotags need a separate review of the reported scene.
PLACES = ('Elfros', 'Wishart', 'Rushville', 'Krasne', 'Wynot', 'Kutawa', 'Touchwood',
          'Birch Creek', 'Wynyard', 'Foam Lake', 'Mozart', 'Leslie', 'Yellowhead')
X_QUERIES = (
    # The first two circles cover both halves of the crossing catchment's bounding box.
    # The third includes neighbouring corridor reports around Elfros.
    '(point_radius:[-103.999 51.446 20km] OR point_radius:[-103.999 51.649 20km] '
    'OR point_radius:[-103.8607 51.7433 16km]) -is:retweet',
    '(Elfros OR Wynyard OR Wishart OR Krasne OR Wynot OR Kutawa OR Rushville OR Touchwood OR '
    '"Foam Lake" OR "Birch Creek" OR "Hwy 16" OR "Highway 16" OR Yellowhead) '
    '(flood OR flooding OR flooded OR runoff OR culvert OR washout OR "washed out" OR '
    '"water over" OR "water across" OR overtopping OR "ice jam") -is:retweet',
    '(Elfros OR "RM of Elfros") -is:retweet',
)
WATER = re.compile(r'\b(?:flood\w*|wash(?:ed[ -]?out|outs?)|run[ -]?off|culverts?|ice[ -]?jams?|'
                   r'overtopp\w*|high water|water (?:is )?(?:over|across|rising)|rising water|sandbag\w*)\b', re.I)


def request_json(endpoint, params, token=None):
    request = Request(endpoint + '?' + urlencode(params), headers={'User-Agent': 'RailwayWeatherPrediction/1.0'})
    if token:
        # A redirect must never forward the bearer token to another origin.
        request.add_unredirected_header('Authorization', 'Bearer ' + token)
    with urlopen(request, timeout=8) as response:
        body = response.read(2_000_001)
    if len(body) > 2_000_000:
        raise ValueError('Oversized search response')
    return json.loads(body)


def source_url(value, source):
    if source == 'facebook-public-link':
        # Reviewed public group permalinks can be supplied independently of the Pages API.
        source = 'facebook-pages'
    if not isinstance(value, str) or len(value) > 2048:
        return None
    parts = urlsplit(value)
    if parts.scheme != 'https' or parts.netloc not in ALLOWED_HOSTS.get(source, set()):
        return None
    if source == 'x-search':
        match = re.fullmatch(r'/(?:i/(?:web/)?|[\w]{1,15}/)status/(\d+)', parts.path)
        return 'https://x.com/i/status/' + match[1] if match else None
    if source == 'facebook-pages' and parts.path in ('/permalink.php', '/story.php', '/photo/', '/photo.php'):
        # Preserve canonical IDs only. Share/tracking parameters may identify the viewer.
        keys = ('fbid',) if 'photo' in parts.path else ('story_fbid', 'id')
        args = parse_qs(parts.query)
        if any(not re.fullmatch(r'[A-Za-z0-9]+', (args.get(k) or [''])[0]) for k in keys):
            return None
        return urlunsplit(('https', 'www.facebook.com', parts.path,
                           urlencode({k: args[k][0] for k in keys}), ''))
    if source == 'facebook-pages' and not re.fullmatch(r'/(?:[^/?]+/(?:posts|videos)|reel|groups/[^/?]+/(?:posts|permalink))/[\w.-]+/?', parts.path):
        return None
    if source in ('bluesky-search', 'waterportal-archive') and not re.fullmatch(r'/profile/[\w.:%-]+/post/[\w~-]+', parts.path):
        return None
    if not parts.path.strip('/'):
        return None
    return urlunsplit(('https', parts.netloc, parts.path, '', ''))


def linked_post_url(value):
    """Accept public post-shaped links, without following redirects or requesting a platform."""
    if not isinstance(value, str) or len(value) > 2048 or re.search(r'[\s\\\x00-\x1f]', value):
        return None
    try:
        parts = urlsplit(value)
        if parts.scheme != 'https':
            return None
        parts = parts._replace(netloc=parts.netloc.lower())
        if parts.netloc == 'mobile.twitter.com':
            parts = parts._replace(netloc='twitter.com')
        if parts.netloc in ALLOWED_HOSTS['x-search']:
            path = re.sub(r'/(?:photo|video)/\d+/?$', '', parts.path).rstrip('/')
            return source_url(urlunsplit(parts._replace(path=path)), 'x-search')
        if parts.netloc not in ALLOWED_HOSTS['facebook-pages']:
            return None
        # Keep a direct link to the post. Share buttons and links to profiles or comments
        # provide no evidence of a particular original post being cited.
        query = parse_qs(parts.query)
        if {'comment_id', 'reply_comment_id'} & query.keys():
            return None
        identifier = r'(?:\d+|pfbid[A-Za-z0-9]+)'
        if parts.path in ('/permalink.php', '/story.php'):
            if not re.fullmatch(identifier, (query.get('story_fbid') or [''])[0]):
                return None
            if not (query.get('id') or [''])[0].isdigit():
                return None
        elif parts.path in ('/photo', '/photo/', '/photo.php'):
            if not (query.get('fbid') or [''])[0].isdigit():
                return None
            parts = parts._replace(path='/photo/')
        elif photo := re.fullmatch(r'/[\w.-]+/photos/(?:[\w.-]+/)?(\d+)/?', parts.path):
            parts = parts._replace(path='/photo/', query=urlencode({'fbid': photo[1]}))
        elif not re.fullmatch(r'/(?:[\w.-]+/(?:posts|videos)|groups/[\w.-]+/(?:posts|permalink)|reel)/'
                              + identifier + r'/?', parts.path):
            return None
        else:
            parts = parts._replace(path=parts.path.rstrip('/'))
        return source_url(urlunsplit(parts._replace(netloc='www.facebook.com')), 'facebook-pages')
    except ValueError:
        return None


class ArticlePostLinks(HTMLParser):
    """Read anchors, official embedded posts, and whole-URL text from an article body."""

    def __init__(self):
        super().__init__()
        self.links = set()

    def add(self, value):
        url = linked_post_url(value)
        if url:
            self.links.add(url)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'a':
            self.add(attrs.get('href'))
        elif tag in ('blockquote', 'div'):
            self.add(attrs.get('cite') or attrs.get('data-href'))
        elif tag == 'iframe':
            src = attrs.get('src') or ''
            if src.startswith('https://www.facebook.com/plugins/post.php?'):
                self.add((parse_qs(urlsplit(src).query).get('href') or [''])[0])
            elif src.startswith('https://platform.twitter.com/embed/Tweet.html?'):
                tweet = (parse_qs(urlsplit(src).query).get('id') or [''])[0]
                if tweet.isdigit():
                    self.add('https://x.com/i/status/' + tweet)

    def handle_data(self, data):
        if self.lasttag not in ('script', 'style') and data.strip().startswith('https://'):
            self.add(data.strip())


def place_hint(text):
    return next((name for name in PLACES if re.search(r'\b' + re.escape(name) + r'\b', text, re.I)), None)


def candidate(source, url, stamp, reason, **hints):
    url = source_url(url, source)
    stamp = instant(stamp)
    if url and stamp:
        return {'sourceId': source, 'sourceUrl': url, 'publishedAt': iso(stamp), 'reason': reason,
                **{key: value for key, value in hints.items() if value is not None}}
    return None


def coordinates(values, size):
    if (not isinstance(values, list) or len(values) != size
        or not all(type(number) in (int, float) and math.isfinite(number)
                   and abs(number) <= (180 if i % 2 == 0 else 90) for i, number in enumerate(values))):
        return None
    return values


def x_pages(get, start, end, token, archive, limit):
    endpoint = 'https://api.x.com/2/tweets/search/' + ('all' if archive else 'recent')
    for query in X_QUERIES:
        params = {'query': query, 'start_time': iso(start), 'end_time': iso(end),
                  'tweet.fields': 'created_at,geo,attachments,referenced_tweets', 'expansions': 'geo.place_id',
                  'place.fields': 'full_name,geo', 'max_results': 25}
        cursors = set()
        for i in range(limit):
            payload = get(endpoint, params, token)
            # A successful empty search has result_count=0; errors-only JSON is not an empty search.
            if payload.get('errors') or type(payload.get('meta', {}).get('result_count')) is not int:
                raise ValueError('Incomplete X response')
            records = payload.get('data', [])
            if not isinstance(records, list) or len(records) != payload['meta']['result_count']:
                raise ValueError('Invalid X records')
            places = {p['id']: p for p in payload.get('includes', {}).get('places', [])}
            found = []
            for row in records:
                post_id = row.get('id', '')
                if not re.fullmatch(r'\d+', post_id) or any(
                    r.get('type') == 'retweeted' for r in row.get('referenced_tweets', [])):
                    continue
                geo = row.get('geo', {})
                place = places.get(geo.get('place_id'), {})
                text = row.get('text', '')
                media = bool(row.get('attachments', {}).get('media_keys'))
                if WATER.search(text):
                    reason = 'Water-related wording; verify the reported location and conditions'
                elif media:
                    reason = 'Local search hit with media; review the original'
                else:
                    continue
                found.append(candidate('x-search', 'https://x.com/i/status/' + post_id, row.get('created_at'), reason,
                                       postPlace=place.get('full_name'), postBounds=coordinates(place.get('geo', {}).get('bbox'), 4),
                                       postCoordinates=coordinates(geo.get('coordinates', {}).get('coordinates'), 2),
                                       mentionedPlace=place_hint(text)))
            cursor = payload['meta'].get('next_token')
            capped = bool(cursor and (i + 1 == limit or cursor in cursors))
            yield len(records), found, capped
            if not cursor or capped:
                break
            cursors.add(cursor)
            params['next_token'] = cursor


def facebook_pages(get, start, end, token, page_ids, limit, photo_reader=None):
    attachments_field = 'attachments{media_type,media}' if photo_reader else 'attachments{media_type}'
    photos_left = MAX_PHOTOS
    for page_id in page_ids:
        params = {'since': int(start.timestamp()), 'until': int(end.timestamp()), 'limit': 50,
                  'fields': f'from,id,created_time,message,permalink_url,privacy,is_published,is_hidden,{attachments_field},place{{name}}'}
        cursors = set()
        for i in range(limit):
            payload = get(f'https://graph.facebook.com/v27.0/{page_id}/feed', params, token)
            records = payload.get('data')
            if not isinstance(records, list) or payload.get('error'):
                raise ValueError('Invalid Page response')
            found = []
            for row in records:
                if ((row.get('from') or {}).get('id') != page_id or row.get('is_published') is not True or row.get('is_hidden') is True
                    or (row.get('privacy') or {}).get('value') != 'EVERYONE'):
                    continue
                text = row.get('message') or ''
                attachments = (row.get('attachments') or {}).get('data', [])
                media = any(a.get('media_type') in ('photo', 'video', 'album') for a in attachments)
                stamp = instant(row.get('created_time'))
                if not stamp or not start <= stamp < end or not source_url(row.get('permalink_url'), 'facebook-pages'):
                    continue
                place = place_hint(text)
                if WATER.search(text):
                    reason = 'Local Page mentions water conditions; verify the affected place'
                elif media:
                    reason = 'Read the attached image or video; verify the original before routing'
                    if photo_reader and photos_left:
                        for attachment in attachments:
                            if attachment.get('media_type') != 'photo':
                                continue
                            url = ((attachment.get('media') or {}).get('image') or {}).get('src')
                            if not url:
                                continue
                            photos_left -= 1
                            words = photo_reader(url)
                            if words and WATER.search(words):
                                place = place_hint(words) or place
                                reason = 'Image OCR found water-related wording; verify the notice and its location'
                                break
                            if words is None:
                                reason = 'Image OCR unavailable; read the original notice'
                            if photos_left == 0:
                                break
                else:
                    continue
                found.append(candidate('facebook-pages', row.get('permalink_url'), row.get('created_time'), reason,
                                       mentionedPlace=place, postPlace=(row.get('place') or {}).get('name')))
            paging = payload.get('paging', {})
            more = bool(paging.get('next'))
            cursor = paging.get('cursors', {}).get('after')
            capped = more and (not cursor or cursor in cursors or i + 1 == limit)
            yield len(records), found, capped
            if not more or capped:
                break
            cursors.add(cursor)
            # Reconstruct pagination. The provider next URL can contain the access token.
            params['after'] = cursor


def bluesky_pages(get, start, end, limit):
    endpoint = 'https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts'
    for query in ('Elfros', '"Birch Creek" Saskatchewan', 'Wishart Saskatchewan', '"Foam Lake" flooding', 'Wynyard runoff'):
        params = {'q': query, 'since': iso(start), 'until': iso(end), 'sort': 'latest', 'limit': 50}
        cursors = set()
        for i in range(limit):
            payload = get(endpoint, params)
            posts = payload['posts']
            if not isinstance(posts, list):
                raise ValueError('Invalid search response')
            found = []
            for post in posts:
                uri = re.fullmatch(r'at://(did:[\w.:%-]+)/app\.bsky\.feed\.post/([\w~-]+)', post.get('uri', ''))
                if not uri or post.get('labels') or post.get('author', {}).get('labels'):
                    continue
                record = post['record']
                text = record.get('text') or ''
                if not WATER.search(text) and not post.get('embed'):
                    continue
                found.append(candidate('bluesky-search', f'https://bsky.app/profile/{uri[1]}/post/{uri[2]}',
                                       record.get('createdAt'), 'Local search hit; inspect the original and any media',
                                       mentionedPlace=place_hint(text)))
            cursor = payload.get('cursor')
            capped = bool(cursor and (cursor in cursors or i + 1 == limit))
            yield len(posts), found, capped
            if not cursor or capped:
                break
            cursors.add(cursor)
            params['cursor'] = cursor


def tid_before(stamp):
    # The reference PDS uses a record key as its exclusive listRecords cursor.
    # AT Protocol timestamps occupy the upper 53 bits of a sortable base32 key.
    value = (int(stamp.timestamp()) * 1_000_000 + stamp.microsecond) << 10
    alphabet = '234567abcdefghijklmnopqrstuvwxyz'
    return ''.join(alphabet[(value >> shift) & 31] for shift in range(60, -1, -5))


def waterportal_pages(get, start, end, limit):
    # This known public publisher's host is pinned. A moved repository is a coverage gap.
    endpoint = 'https://psathyrella.us-west.host.bsky.network/xrpc/com.atproto.repo.listRecords'
    # Allow a day on each side for differences between publication and record creation.
    floor = tid_before(start - timedelta(days=1))
    params = {'repo': 'waterportal.bsky.social', 'collection': 'app.bsky.feed.post',
              'limit': 100, 'cursor': tid_before(end + timedelta(days=1))}
    for page in range(limit):
        payload = get(endpoint, params)
        records = payload['records']
        if not isinstance(records, list):
            raise ValueError('Invalid repository records')
        found = []
        scanned = 0
        for row in records:
            value = row['value']
            stamp = instant(value.get('createdAt'))
            if stamp is None or not start <= stamp < end or value.get('reply') or value.get('labels'):
                continue
            scanned += 1
            external = (value.get('embed') or {}).get('external') or {}
            text = (value.get('text') or '') + ' ' + (external.get('title') or '')
            uri = re.fullmatch(r'at://(did:[\w.:%-]+)/app\.bsky\.feed\.post/([\w~-]+)', row['uri'])
            location = place_hint(text)
            if uri and location and WATER.search(text):
                found.append(candidate('waterportal-archive', f'https://bsky.app/profile/{uri[1]}/post/{uri[2]}',
                                       iso(stamp), 'News relay mentions a local place and water; check its original',
                                       mentionedPlace=location))
        cursor = payload.get('cursor')
        more = bool(records and cursor and cursor > floor)
        capped = more and (page + 1 == limit or cursor >= params['cursor'])
        yield scanned, found, capped
        if not more or capped:
            break
        params['cursor'] = cursor


def publisher_pages(get, source, start, end, limit):
    domain = PUBLISHER_DOMAINS[source]
    # WP filters site-local post_date. Pad the request across time zones and enforce
    # the exact half-open window using the publisher's independent date_gmt field.
    params = {'after': (start - timedelta(days=1)).replace(tzinfo=None).isoformat(timespec='seconds'),
              'before': (end + timedelta(days=1)).replace(tzinfo=None).isoformat(timespec='seconds'),
              'per_page': 50, '_fields': 'link,date_gmt,title,content'}
    for i in range(limit):
        params['page'] = i + 1
        try:
            rows = get(f'https://{domain}/wp-json/wp/v2/posts', params)
        except HTTPError as error:
            if i and error.code == 400:  # WordPress returns 400 past its last full page.
                try:
                    if json.loads(error.read(4096)).get('code') == 'rest_post_invalid_page_number':
                        error.close()
                        return
                except (ValueError, AttributeError):
                    pass
            raise
        if not isinstance(rows, list):
            raise ValueError('Invalid publisher response')
        found = []
        in_window = 0
        for row in rows:
            date_gmt = datetime.fromisoformat(row['date_gmt'])
            stamp = iso(date_gmt if date_gmt.tzinfo else date_gmt.replace(tzinfo=UTC))
            if not start <= instant(stamp) < end:
                continue
            in_window += 1
            text = plain_text(row['title']['rendered'] + ' ' + row['content']['rendered'])
            location = place_hint(text)
            if source == 'wsa-archive':
                # Broad provincial outlook areas are leads only. Yorkton and Tisdale
                # can bound an advisory without placing flooding at Birch Creek.
                region = re.search(r'\b(?:Yorkton|Tisdale)\b', text, re.I)
                if not (location or region) or not (WATER.search(text) or re.search(r'\bhigh[ -]flow\b', text, re.I)):
                    continue
                reason = 'Provincial water bulletin names communities in the wider region; review its coverage'
            elif not WATER.search(text) or (source == 'regional-press' and not location):
                continue
            elif source == 'foam-lake':
                reason = 'Public town bulletin mentions water; verify drainage'
            elif re.search(r'\b(?:outlook|forecast|expected)\b', text, re.I):
                reason = f'Regional news mentions {location} in a water outlook; review the original'
            else:
                reason = f'Regional water reporting mentions {location}; check the original and event date'
            article = candidate(source, row['link'], stamp, reason, mentionedPlace=location)
            if article:
                embedded = ArticlePostLinks()
                embedded.feed(row['content']['rendered'])
                embedded.close()
                article['_linkedPostUrls'] = sorted(embedded.links)
                found.append(article)
        more = len(rows) == params['per_page']
        yield in_window, found, more and i + 1 == limit
        if not more:
            break


def reviewed_links(rows):
    """Only reviewed public evidence is eligible for the section router."""
    scopes = {'area', 'located', 'crossing', 'outside', 'regional', 'unresolved'}
    seen = set()
    for row in rows:
        source = row['sourceId']
        url = source_url(row['sourceUrl'], source)
        original = source_url(row['originalUrl'], row.get('originalSourceId', source))
        if not url or not original or url in seen or row['scope'] not in scopes:
            raise ValueError('Invalid or duplicate public evidence')
        reviewed = date.fromisoformat(row['reviewedAt'])
        stamp = instant(row['publishedAt'])
        if not stamp or reviewed < stamp.astimezone(CST).date():
            raise ValueError('Invalid public evidence dates')
        if row.get('observedAt') is not None and not instant(row['observedAt']):
            raise ValueError('Invalid observation time')
        required = ('sourceLabel', 'location', 'hazard', 'summary', 'evidenceMethod')
        if not all(isinstance(row.get(field), str) and row[field].strip() for field in required):
            raise ValueError('Missing evidence description')
        if row['scope'] == 'area' and not row.get('areaId'):
            raise ValueError('Missing report jurisdiction')
        if 'sceneCoordinates' in row and not coordinates(row['sceneCoordinates'], 2):
            raise ValueError('Invalid scene coordinates')
        if row['scope'] == 'located' and 'sceneCoordinates' not in row:
            raise ValueError('Missing verified coordinates')
        if row['scope'] == 'crossing' and not row.get('assetId'):
            raise ValueError('Missing confirmed asset')
        if row['scope'] != 'crossing' and 'assetId' in row:
            raise ValueError('Asset ID requires a crossing-specific report')
        seen.add(url)
        yield {**row, 'sourceUrl': url, 'originalUrl': original, 'publishedAt': iso(stamp)}


def discover(start, end, *, now, env, rows, previous=None, get=request_json, limit=DEFAULT_PAGES, archive=False):
    if not start < end <= now or not 1 <= limit <= MAX_PAGES:
        raise ValueError('Invalid time window or page limit')
    if not archive and start < now - timedelta(days=7, seconds=30):
        raise ValueError('Use archive mode for earlier records')
    checked = iso(now)
    previous = previous or {}
    prior = {c['sourceUrl']: c for c in previous.get('candidates', [])
             if (stamp := instant(c.get('publishedAt'))) and start <= stamp < end}
    old_citations = {(post['postUrl'], ref['articleUrl']): ref for post in previous.get('linkedPosts', [])
                     for ref in post['citations']
                     if (stamp := instant(ref.get('articlePublishedAt'))) and start <= stamp < end}
    citations = {}
    old_sources = {s['id']: s for s in previous.get('sources', [])}
    sources, found = [], {}
    enabled_x = env.get('RWP_X_SEARCH_ENABLED') == 'true' and env.get('RWP_X_BEARER_TOKEN')
    page_ids = [p.strip() for p in env.get('RWP_FACEBOOK_PAGE_IDS', '').split(',') if p.strip()]
    enabled_fb = env.get('RWP_FACEBOOK_PAGE_TOKEN') and page_ids
    for source in ('x-search', 'facebook-pages', 'bluesky-search', 'waterportal-archive', *PUBLISHER_DOMAINS):
        status = {'id': source, 'label': LABELS[source], 'status': 'not-configured', 'scanned': None, 'detail': ''}
        sources.append(status)
        if source == 'x-search' and not enabled_x:
            status['detail'] = 'X API access has not been enabled for this scan.'
            continue
        if source == 'facebook-pages' and not enabled_fb:
            status['detail'] = 'No authorized Page feed configured. Reviewed public originals are listed separately.'
            continue
        # Carry previously completed X coverage forward, with a small overlap for indexing delays.
        # Archive searches always query the whole selected day. Partial scans never advance the checkpoint.
        scan_start = start
        if source == 'x-search' and not archive:
            through = instant(old_sources.get(source, {}).get('coveredThrough'))
            if through and start < through <= end:
                scan_start = max(start, through - timedelta(minutes=15))
                found.update({url: post for url, post in prior.items()
                              if post['sourceId'] == source and instant(post['publishedAt']) < scan_start})
        scanned = 0
        completed_page = truncated = False
        try:
            if source == 'x-search':
                # Recent search rejects dates older than seven days and the latest few seconds.
                x_end = end if archive else end - timedelta(seconds=30)
                if not archive:
                    scan_start = max(scan_start, now - timedelta(days=7) + timedelta(minutes=2))
                pages = x_pages(get, scan_start, x_end, env['RWP_X_BEARER_TOKEN'], archive, limit)
            elif source == 'facebook-pages':
                if len(page_ids) > 8 or any(not p.isdigit() for p in page_ids):
                    raise ValueError('Invalid approved Pages list')
                reader = read_photo if env.get('RWP_FACEBOOK_OCR_ENABLED') == 'true' else None
                pages = facebook_pages(get, start, end, env['RWP_FACEBOOK_PAGE_TOKEN'],
                                       list(dict.fromkeys(page_ids)), limit, photo_reader=reader)
            elif source == 'bluesky-search':
                pages = bluesky_pages(get, start, end, limit)
            elif source == 'waterportal-archive':
                pages = waterportal_pages(get, start, end, limit)
            else:
                pages = publisher_pages(get, source, start, end, limit)
            for count, candidates, capped in pages:
                completed_page = True
                scanned += count
                truncated |= capped
                for post in candidates:
                    published = instant(post['publishedAt']) if post else None
                    if not published or not start <= published < end:
                        continue
                    url = post['sourceUrl']
                    for linked in post.pop('_linkedPostUrls', []):
                        key = (linked, url)
                        prior_seen = instant(old_citations.get(key, {}).get('firstSeenAt'))
                        first_seen = iso(prior_seen) if prior_seen and prior_seen >= published else checked
                        citations[key] = {'publisherId': source, 'articleUrl': url,
                                          'articlePublishedAt': post['publishedAt'],
                                          'firstSeenAt': first_seen}
                    old = prior.get(url, {})
                    same = all(old.get(k) == v for k, v in post.items())
                    first_seen = old.get('firstSeenAt') if same else None
                    post['firstSeenAt'] = first_seen if instant(first_seen) else checked
                    found[url] = post
            status.update(status='partial' if truncated else 'ok', scanned=scanned,
                          detail='Results capped or pagination incomplete.' if truncated else 'Requested search completed.')
            if source == 'x-search' and not truncated:
                status['coveredThrough'] = iso(x_end)
        except (*FEED_ERRORS, AttributeError, IndexError) as error:
            status.update(status='partial' if completed_page else 'unavailable', scanned=scanned if completed_page else None,
                          detail=failure_reason(error))
            if isinstance(error, HTTPError):
                error.close()
        if status['status'] in ('partial', 'unavailable'):
            # A failed or capped search cannot show that a previously found result was removed.
            for key, reference in old_citations.items():
                if reference['publisherId'] == source and reference['articleUrl'] not in found:
                    citations.setdefault(key, reference)
            for url, old in prior.items():
                if old['sourceId'] == source:
                    found.setdefault(url, old)
            if source == 'x-search' and old_sources.get(source, {}).get('coveredThrough'):
                status['coveredThrough'] = old_sources[source]['coveredThrough']
    ledger = list(reviewed_links(rows))
    reviewed = [row for row in ledger if start <= instant(row['publishedAt']) < end]
    sources.append({'id': 'reviewed-links', 'label': LABELS['reviewed-links'], 'status': 'ok', 'scanned': len(rows),
                    'detail': 'Reviewed public permalinks on file; coverage is limited to those originals.'})
    verified_urls = {row[key] for row in reviewed for key in ('sourceUrl', 'originalUrl')}
    known_posts = {linked_post_url(row[key]) for row in ledger for key in ('sourceUrl', 'originalUrl')}
    linked_posts = {}
    for (url, _), reference in sorted(citations.items()):
        if url not in known_posts:
            platform = 'x' if url.startswith('https://x.com/') else 'facebook'
            post = linked_posts.setdefault(url, {'platform': platform, 'postUrl': url,
                                                  'publishedAt': None, 'citations': []})
            post['citations'].append(reference)
    return {'startAt': iso(start), 'endExclusive': iso(end), 'checkedAt': checked, 'sources': sources,
            'manualSearches': manual_searches(start, end), 'linkedPosts': list(linked_posts.values()),
            'candidates': sorted((c for url, c in found.items() if url not in verified_urls),
                                 key=lambda c: (c['publishedAt'], c['sourceUrl']), reverse=True),
            'reviewed': sorted(reviewed, key=lambda r: (r['publishedAt'], r['originalUrl']))}


def manual_searches(start, end):
    # X's native date filter uses calendar days. Widen to cover the Saskatchewan evening.
    through = (end - timedelta(microseconds=1)).date() + timedelta(days=1)
    query = X_QUERIES[1] + f' since:{start.date()} until:{through}'
    return [
        {'label': 'Search X for local water reports · check the original time',
         'url': 'https://x.com/search?' + urlencode({'q': query, 'f': 'live'})},
        {'label': 'Search Facebook posts for Elfros flooding · choose the dates on Facebook',
         'url': 'https://www.facebook.com/search/posts/?' + urlencode({'q': 'Elfros flooding'})},
        {'label': 'Search Facebook posts for Highway 16 · choose the dates on Facebook',
         'url': 'https://www.facebook.com/search/posts/?' + urlencode({'q': 'Highway 16 flooding Saskatchewan'})},
    ]


def read_ledger():
    return json.loads(LEDGER.read_text(encoding='utf-8'))


def municipal_facebook(start, now, previous=None, *, archive=False, get=get_bytes):
    """Watch the municipal homepage. Its relative dates cannot date a Facebook original."""
    checked = iso(now)
    result = {'checkedAt': checked, 'scanned': None, 'posts': []}
    if archive:
        return {**result, 'status': 'snapshot-only',
                'detail': 'The town homepage shows its latest cards. It has no date-searchable Facebook archive.'}
    from birch_municipal_facebook import get_cards
    prior = {p['postUrl']: p for p in (previous or {}).get('posts', [])
             if isinstance(p, dict) and linked_post_url(p.get('postUrl')) == p.get('postUrl')
             and str(p.get('postUrl')).startswith('https://www.facebook.com/')
             and p.get('postUrl') and instant(p.get('firstSeenAt')) and instant(p.get('lastSeenAt'))
             and isinstance(p.get('reason'), str)}
    retained = {url: p for url, p in prior.items() if start <= instant(p['lastSeenAt']) <= now}
    try:
        count, found = get_cards(get('https://foamlake.com/'), linked_post_url)
        for post in found:
            url = post['postUrl']
            retained[url] = {**post, 'firstSeenAt': prior.get(url, {}).get('firstSeenAt', checked), 'lastSeenAt': checked}
        result.update(status='ok', scanned=count,
                      detail='Public Facebook cards republished by the Town of Foam Lake. Dates below record when this app saw each link.')
    except FEED_ERRORS as error:
        result.update(status='unavailable', detail=failure_reason(error))
        if isinstance(error, HTTPError):
            error.close()
    result['posts'] = sorted(retained.values(), key=lambda p: (p['lastSeenAt'], p['postUrl']), reverse=True)
    return result


def main():
    parser = argparse.ArgumentParser(description='Search completed Saskatchewan calendar days for Birch-area public evidence.')
    parser.add_argument('--day', required=True, type=date.fromisoformat, help='First Saskatchewan date, YYYY-MM-DD')
    parser.add_argument('--through', type=date.fromisoformat, help='Last Saskatchewan date, inclusive (default: first date)')
    parser.add_argument('--output', required=True, type=Path, help='Archive result JSON, separate from the live feed')
    parser.add_argument('--page-limit', default=DEFAULT_PAGES, type=int, choices=range(1, MAX_PAGES + 1))
    parser.add_argument('--with-x', action='store_true', help='Enable the paid X archive only with configured authorization')
    args = parser.parse_args()
    if args.output.resolve() == (ROOT / 'public/data/local-reports.json').resolve():
        parser.error('Select an archive output separate from the live feed')
    last = args.through or args.day
    if last < args.day:
        parser.error('The last date must be on or after the first date')
    now = datetime.now(UTC)
    if last >= now.astimezone(CST).date():
        parser.error('Select a completed Saskatchewan day')
    start = datetime.combine(args.day, time.min, CST).astimezone(UTC)
    end = datetime.combine(last + timedelta(days=1), time.min, CST).astimezone(UTC)
    env = dict(os.environ)
    if not args.with_x:
        env.pop('RWP_X_SEARCH_ENABLED', None)
    result = discover(start, end, now=now, env=env, rows=read_ledger(), limit=args.page_limit, archive=True)
    result['municipalFacebook'] = municipal_facebook(start, now, archive=True)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile('w', dir=args.output.parent, encoding='utf-8', delete=False) as target:
        json.dump(result, target, ensure_ascii=False, indent=2)
        target.write('\n')
    Path(target.name).replace(args.output)
    for s in result['sources']:
        print(f"{s['label']}: {s['status']} – {s['detail']}")
    print(f"Reviewed source posts: {len(result['reviewed'])}. Additional leads: {len(result['candidates'])}.")
    if args.with_x and not any(s['id'] == 'x-search' and s['status'] == 'ok' for s in result['sources']):
        print('The requested native X archive search was incomplete. See provider status in the saved result.')
        return 1
    return 0 if any(s['status'] in ('ok', 'partial') for s in result['sources'] if s['id'] != 'reviewed-links') else 1


if __name__ == '__main__':
    raise SystemExit(main())
