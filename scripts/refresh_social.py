"""Collect recent public mentions of water hazards in the Birch Creek / Elfros search area."""

import hashlib
import json
import os
import re
import socket
import ssl
import sys
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public/data/local-reports.json"
UTC = timezone.utc
WINDOW = timedelta(days=7)
ATOM = "{http://www.w3.org/2005/Atom}"
CHANNEL = "UCO0GCtNd8ZsjnFZqeg9IIyg"
ACTOR = "waterportal.bsky.social"
COMMUNITY = "at://did:plc:nqsjbxqhf3nzz2ghroidxniu/app.bsky.feed.generator/aaadhplnwmsy4"
SOURCES = {
    "regional-video": "Regional Saskatchewan video",
    "community-posts": "Saskatchewan community posts",
    "water-news": "WaterPortal news relay",
    "public-notices": "Saskatchewan Water Security Agency notices",
}
# The gazetteer is a list of search labels, not an assertion of drainage connectivity.
PLACES = ("Elfros", "Wishart", "Rushville", "Krasne", "Wynot", "Kutawa", "Touchwood", "Birch Creek")
HAZARDS = {
    "Water over a road": r"water (?:over|across|covering) (?:the |a )?(?:road|highway|grid)",
    "Culvert blockage": r"(?:blocked|plugged|frozen) culvert|culvert (?:is |was )?(?:blocked|plugged|frozen)",
    "Ice jam": r"ice[ -]?jams?",
    "High water": r"high water|rising (?:water|creek)|overtopp(?:ed|ing)",
    "Flooding": r"flood(?:ed|ing|waters?)?|wash(?:ed[ -]?out|outs?)",
}


def iso(value):
    return value.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def instant(value):
    if not isinstance(value, str):
        return None
    try:
        stamp = datetime.fromisoformat(value)
        return stamp.astimezone(UTC) if stamp.tzinfo else None
    except ValueError:
        return None


def get_bytes(url):
    request = Request(url, headers={"User-Agent": "RailwayWeatherPrediction/1.0 (+https://github.com/orgonag/RailwayWeatherPrediction)"})
    with urlopen(request, timeout=15) as response:
        data = response.read(2_000_001)
    if len(data) > 2_000_000:
        raise ValueError("Feed exceeded size limit")
    return data


def youtube_items(get):
    root = ET.fromstring(get("https://www.youtube.com/feeds/videos.xml?channel_id=" + CHANNEL))
    yt = "{http://www.youtube.com/xml/schemas/2015}"
    # The feed header can omit the UC prefix, while each video retains it.
    if root.tag != ATOM + "feed" or root.findtext(yt + "channelId") not in (CHANNEL, CHANNEL.removeprefix("UC")):
        raise ValueError("Unexpected channel feed")
    items = []
    for entry in root.findall(ATOM + "entry"):
        video = entry.findtext(yt + "videoId") or ""
        if entry.findtext(yt + "channelId") != CHANNEL or not re.fullmatch(r"[A-Za-z0-9_-]{11}", video):
            continue
        title = entry.findtext(ATOM + "title") or ""
        description = entry.findtext(".//{http://search.yahoo.com/mrss/}description") or ""
        url = "https://www.youtube.com/watch?v=" + video
        items.append((url, entry.findtext(ATOM + "published"), title + ". " + description, url))
    return items


def bsky_items(get, cutoff, community=False):
    items = []
    method = "getFeed" if community else "getAuthorFeed"
    params = {"feed": COMMUNITY, "limit": 50} if community else {"actor": ACTOR, "filter": "posts_no_replies", "limit": 50}
    for _ in range(3):
        data = json.loads(get("https://public.api.bsky.app/xrpc/app.bsky.feed." + method + "?" + urlencode(params)))
        if not isinstance(data.get("feed"), list):
            raise ValueError("Unexpected Bluesky feed")
        for row in data["feed"]:
            post = row.get("post", {})
            author = post.get("author", {})
            uri = re.fullmatch(r"at://(did:[A-Za-z0-9:.%-]+)/app\.bsky\.feed\.post/([a-zA-Z0-9._~-]+)", post.get("uri", ""))
            if not uri or row.get("reason") or post.get("labels") or author.get("labels"):
                continue
            if not community and author.get("handle") != ACTOR:
                continue
            record = post["record"]
            external = (post.get("embed") or {}).get("external") or {}
            url = "https://bsky.app/profile/" + uri[1] + "/post/" + uri[2]
            items.append((url, record.get("createdAt"), str(record.get("text") or "") + ". " +
                          str(external.get("title") or ""), external.get("uri") or url))
        cursor = data.get("cursor")
        # An authored post can be pinned; stop only when the page's last entry is old.
        tail = data["feed"][-1] if data["feed"] else {}
        tail_time = instant((tail.get("reason") or {}).get("indexedAt") or tail.get("post", {}).get("indexedAt"))
        if not cursor or cursor == params.get("cursor") or (tail_time and tail_time < cutoff):
            break
        params["cursor"] = cursor
    return items


def notice_url(url):
    return isinstance(url, str) and urlsplit(url).scheme == "https" and urlsplit(url).netloc in ("wsask.ca", "www.wsask.ca")


def plain_text(html):
    return unescape(re.sub(r"<[^>]*>", " ", html))


def notice_bytes(get, url):
    body = get(url)
    preview = body[:32000].lower().lstrip()
    if preview.startswith((b"<!doctype html", b"<html")) and any(
        tag in preview for tag in (b"access denied", b"captcha", b"challenge-platform", b"checking your browser", b"just a moment")
    ):
        raise PublisherRestriction("Publisher returned an access challenge")
    return body


def rss_notices(get):
    root = ET.fromstring(notice_bytes(get, "https://wsask.ca/feed/"))
    if root.find("channel") is None or root.findtext("channel/title") != "Water Security Agency":
        raise ValueError("Unexpected notices feed")
    items = []
    for item in root.findall("channel/item"):
        url = item.findtext("link") or ""
        if not notice_url(url):
            raise ValueError("Invalid notice link")
        when = parsedate_to_datetime(item.findtext("pubDate", ""))
        description = plain_text(item.findtext("description", ""))
        items.append((url, iso(when) if when.tzinfo else None, item.findtext("title", "") + ". " + description, url))
    return items


def json_notices(get):
    # WordPress date_gmt is UTC even when the serialized time has no offset.
    posts = json.loads(notice_bytes(get, "https://wsask.ca/wp-json/wp/v2/posts?per_page=10&_fields=link,date_gmt,title,excerpt"))
    if not isinstance(posts, list):
        raise ValueError("Invalid notices response")
    items = []
    for post in posts:
        url = post["link"]
        date = datetime.fromisoformat(post["date_gmt"])
        if not notice_url(url):
            raise ValueError("Invalid notice link")
        date = date if date.tzinfo else date.replace(tzinfo=UTC)
        text = plain_text(post["title"]["rendered"]) + ". " + plain_text(post["excerpt"]["rendered"])
        items.append((url, iso(date), text, url))
    return items


FEED_ERRORS = (HTTPError, URLError, TimeoutError, OSError, ValueError, ET.ParseError, KeyError, TypeError)


class NoticeUnavailable(ValueError):
    """Contains safe failure categories only, never response text."""


class PublisherRestriction(NoticeUnavailable):
    """Publisher explicitly denied or challenged anonymous access."""


def failure_reason(error):
    if isinstance(error, NoticeUnavailable):
        return str(error)
    if isinstance(error, HTTPError):
        return f"HTTP {error.code}"
    cause = error.reason if isinstance(error, URLError) else error
    if isinstance(cause, ssl.SSLCertVerificationError):
        return "Certificate verification failed"
    if isinstance(cause, ssl.SSLError):
        return "TLS connection failed"
    if isinstance(cause, socket.gaierror):
        return "DNS lookup failed"
    if isinstance(cause, TimeoutError):
        return "Request timed out"
    if isinstance(cause, OSError):
        return "Network connection failed"
    if isinstance(error, ET.ParseError):
        return "Invalid XML response"
    if isinstance(error, json.JSONDecodeError):
        return "Invalid JSON response"
    return "Unexpected feed structure or value"


def notice_items(get):
    try:
        return json_notices(get)
    except PublisherRestriction:
        raise
    except FEED_ERRORS as error:
        json_failure = failure_reason(error)
        cause = error.reason if isinstance(error, URLError) else error
        if (isinstance(error, HTTPError) and error.code in (401, 403, 429, 451)) or isinstance(cause, ssl.SSLError):
            raise NoticeUnavailable("Publisher JSON: " + json_failure) from error
    try:
        items = rss_notices(get)
    except FEED_ERRORS as error:
        raise NoticeUnavailable(f"Publisher JSON: {json_failure}; RSS: {failure_reason(error)}") from error
    print(f"public-notices: publisher RSS succeeded after JSON request failed ({json_failure})")
    return items


NEGATED_BEFORE = re.compile(
    r"\b(?:no|not|without|never|isn['’]t|wasn['’]t|weren['’]t)"
    r"(?:\s+(?:signs?|reports?|evidence|longer|any|of|currently|yet|been|a|an|major|local)){0,5}\s+$", re.I)
NEGATED_AFTER = re.compile(r"\s+(?:(?:was|is|has been)\s+)?(?:ruled out|unlikely|absent)\b", re.I)


def hazard_mentions(clause):
    for hazard, pattern in HAZARDS.items():
        for hit in re.finditer(r"\b(?:" + pattern + r")\b", clause, re.I):
            if not NEGATED_BEFORE.search(clause[:hit.start()]) and not NEGATED_AFTER.match(clause[hit.end():]):
                yield hazard, hit


def match_item(text, source_id):
    region = bool(re.search(r"\b(?:Saskatchewan|SK|SKstorm|Elfros)\b", text, re.I))
    # A local hamlet is sometimes mentioned without a province in the two provincial feeds.
    regional_source = source_id in ("community-posts", "public-notices")
    places = [p for p in PLACES if region or (regional_source and p in ("Wishart", "Krasne", "Kutawa", "Wynot"))]
    if not places:
        return None
    place_pattern = r"\b(?:" + "|".join(re.escape(p) for p in places) + r")\b"
    for clause in re.split(r"[.!?;\n]+|\b(?:but|however|whereas)\b", text, flags=re.I):
        locations = list(re.finditer(place_pattern, clause, re.I))
        for hazard, hit in hazard_mentions(clause):
            for location in locations:
                gap = max(hit.start() - location.end(), location.start() - hit.end())
                if gap <= 130:
                    return location.group().title(), hazard
    return None


def reference_id(reference, fallback):
    parts = urlsplit(reference)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        parts = urlsplit(fallback)
    host = parts.hostname.lower().removeprefix("www.")
    if host == "youtu.be":
        reference = "youtube:" + parts.path.strip("/")
    elif host == "youtube.com" and parts.path == "/watch" and parse_qs(parts.query).get("v"):
        reference = "youtube:" + parse_qs(parts.query)["v"][0]
    else:
        query = {k: v for k, v in parse_qs(parts.query).items() if not k.startswith("utm_") and k not in ("fbclid", "gclid")}
        reference = urlunsplit(("https", host, parts.path.rstrip("/"), urlencode(sorted(query.items()), doseq=True), ""))
    return hashlib.sha256(reference.encode()).hexdigest()[:24]


def collect(previous, now, fetchers):
    checked = iso(now)
    cutoff = now - WINDOW
    prior_sources = {s["id"]: s for s in previous.get("sources", [])}
    prior_mentions = {}
    for report in previous.get("reports", []):
        for m in report["mentions"]:
            prior_mentions[(m["sourceId"], m["sourceUrl"])] = (report["id"], m)
    groups, statuses = {}, []
    for source_id, label in SOURCES.items():
        prior_ok = prior_sources.get(source_id, {}).get("lastSuccessAt")
        status = {"id": source_id, "label": label, "checkedAt": checked, "lastSuccessAt": prior_ok,
                  "candidatesChecked": None, "status": "unavailable"}
        matches = {}
        try:
            items = fetchers[source_id]()
            for url, published, text, reference in items:
                stamp = instant(published)
                if stamp is None or not cutoff <= stamp <= now:
                    continue
                match = match_item(text, source_id)
                if not match:
                    continue
                group_id = reference_id(reference, url)
                prior_group, prior = prior_mentions.get((source_id, url), (None, {}))
                first_seen = prior.get("firstSeenAt") if (prior_group == group_id and
                    prior.get("location") == match[0] and prior.get("hazard") == match[1]) else None
                matches[url] = (group_id, {"sourceId": source_id, "sourceUrl": url,
                    "publishedAt": iso(stamp), "firstSeenAt": first_seen or checked,
                    "location": match[0], "hazard": match[1]})
            status.update(status="ok", lastSuccessAt=checked, candidatesChecked=len(items))
        except FEED_ERRORS as error:
            status["failure"] = failure_reason(error)
            matches = {url: record for (sid, url), record in prior_mentions.items()
                       if sid == source_id and (instant(record[1].get("publishedAt")) or datetime.min.replace(tzinfo=UTC)) >= cutoff}
        for group_id, mention in matches.values():
            groups.setdefault(group_id, []).append(mention)
        statuses.append(status)
    reports = []
    for group_id, mentions in groups.items():
        mentions.sort(key=lambda m: (m["publishedAt"], m["sourceUrl"]))
        original = mentions[0]
        reports.append({"id": group_id, "location": original["location"], "hazard": original["hazard"],
                        "observedAt": None, "publishedAt": original["publishedAt"],
                        "firstSeenAt": min(m["firstSeenAt"] for m in mentions), "mentions": mentions})
    successes = [s["lastSuccessAt"] for s in statuses if s["lastSuccessAt"]]
    return {"schemaVersion": 1, "pilot": "birch-elfros", "checkedAt": checked,
            "lastSuccessAt": max(successes, default=None), "sources": statuses,
            "reports": sorted(reports, key=lambda report: (report["publishedAt"], report["id"]), reverse=True)}


def main():
    previous = json.loads(OUTPUT.read_text()) if OUTPUT.exists() else {}
    now = datetime.now(UTC)
    result = collect(previous, now, {"regional-video": lambda: youtube_items(get_bytes),
                                     "community-posts": lambda: bsky_items(get_bytes, now - WINDOW, community=True),
                                     "water-news": lambda: bsky_items(get_bytes, now - WINDOW),
                                     "public-notices": lambda: notice_items(get_bytes)})
    from search_birch_social import discover, municipal_facebook, read_ledger

    result["discovery"] = discover(now - WINDOW, now, now=now, env=os.environ, rows=read_ledger(),
                                   previous=previous.get("discovery"))
    result["discovery"]["municipalFacebook"] = municipal_facebook(
        now - WINDOW, now, (previous.get("discovery") or {}).get("municipalFacebook"))
    with NamedTemporaryFile("w", dir=OUTPUT.parent, delete=False) as target:
        json.dump(result, target, indent=2, ensure_ascii=False)
        target.write("\n")
    Path(target.name).replace(OUTPUT)
    for source in result["sources"]:
        print(source["id"], source["status"], source.get("failure") or source["candidatesChecked"])
    print("Birch-area mentions:", len(result["reports"]))
    return 0 if any(s["status"] == "ok" for s in result["sources"]) else 1


if __name__ == "__main__":
    sys.exit(main())
