"""Compare gauge and public-source inspection times for track sections and individual crossings."""
import csv
from datetime import datetime, timedelta, timezone
import json
import math
from pathlib import Path
from statistics import quantiles
from urllib.parse import urlsplit

from refresh_water_coverage import distance_km, point_in_geometry

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'public/data'
PILOT = ROOT / 'research/pilot'
OUTPUT = DATA / 'crossing-comparison.json'
HOUR = timedelta(hours=1)
PERCENTILES = (80, 90, 95)
YEARS = (2020, 2021, 2022, 2023)
PRIMARY = 90
CST = timezone(-timedelta(hours=6))
BIRCH_FLOW_URL = ('https://wateroffice.ec.gc.ca/services/real_time_data/csv/inline?stations%5B%5D=05MA011'
                  '&parameters%5B%5D=47&start_date=2026-03-01+06%3A00%3A00&end_date=2026-04-25+05%3A59%3A59')
DAILY_URL = 'https://api.weather.gc.ca/collections/hydrometric-daily-mean'


def stamp(value):
    t = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if t.utcoffset() is None:
        raise ValueError('A timestamp requires a zone')
    return t.astimezone(timezone.utc)


def iso(t):
    return t.isoformat(timespec='seconds').replace('+00:00', 'Z') if t is not None else None


def read(name):
    return json.loads((DATA / name).read_text())


def read_csv(name):
    with (PILOT / name).open(newline='') as source:
        return list(csv.DictReader(source))


def discharge(value):
    if value is None or value == '':
        return None
    q = float(value)
    if not math.isfinite(q) or q < 0:
        raise ValueError('Expected non-negative finite discharge')
    return q


def seasonal_baseline(rows):
    # Count every calendar day in Apr/May. A missing or rejected day cannot silently
    # turn an incomplete season into an apparently full set of observations.
    records = {}
    for row in rows:
        date = datetime.strptime(row['date'], '%Y-%m-%d').date()
        if date.year in YEARS and date.month in (4, 5):
            if date in records:
                raise ValueError('Duplicate historical station date')
            records[date] = row
    expected = 61 * len(YEARS)
    counts = {'years': list(YEARS), 'expectedDays': expected, 'excludedIceDays': 0,
              'excludedPartialDays': 0, 'estimatedDays': 0, 'missingDays': expected - len(records),
              'otherExcludedDays': 0}
    retained, years_with_data = [], set()
    for date, row in records.items():
        flag = row['qualifier'].strip().lower()
        value = discharge(row['flowM3s'])
        if 'ice' in flag:
            counts['excludedIceDays'] += 1
        elif 'partial' in flag:
            counts['excludedPartialDays'] += 1
        elif value is None:
            counts['missingDays'] += 1
        elif flag in ('', 'estimated'):
            retained.append(value)
            years_with_data.add(date.year)
            counts['estimatedDays'] += int(flag == 'estimated')
        else:
            counts['otherExcludedDays'] += 1
    if years_with_data != set(YEARS):
        raise ValueError('Each reference spring needs usable observations')
    counts['validDays'] = len(retained)
    return sorted(retained), counts


def hourly_means(rows):
    flow = {}
    for row in rows:
        t = stamp(row['at'])
        if t.minute or t.second or t.microsecond or t in flow:
            raise ValueError('Expected unique on-hour measurements')
        value = discharge(row['flowM3s'])
        flow[t] = value if row['qualifier'] in ('unflagged', 'quality_unknown') else None
    means = {}
    for t in sorted(flow):
        values = [flow.get(t - i * HOUR) for i in range(24)]
        means[t] = math.fsum(values) / 24 if all(q is not None for q in values) else None
    return flow, means


def first_gauge(means, start, end, threshold):
    """Return first known watch in [start,end), tracing a continuous opening watch back."""
    if not start < end or start.minute or end.minute:
        raise ValueError('Invalid hourly comparison window')
    t, incomplete = start, False
    while t < end:
        q = means.get(t)
        if q is None:
            incomplete = True
        elif q >= threshold:
            if t == start:
                first = t
                prev = means.get(first - HOUR)
                while prev is not None and prev >= threshold:
                    first -= HOUR
                    prev = means.get(first - HOUR)
                # An earlier available below-threshold hour establishes this episode's onset.
                status = 'active-at-start' if prev is None else 'flagged'
                return status, first, means[first]
            if incomplete:
                return 'incomplete', None, None
            return 'flagged', t, q
        t += HOUR
    return 'incomplete' if incomplete else 'no-flag', None, None


def platform(url):
    host = urlsplit(url).hostname or ''
    for name, sites in [('Facebook', ('facebook.com',)), ('X', ('x.com', 'twitter.com'))]:
        if any(host == site or host.endswith('.' + site) for site in sites):
            return name
    return None


def social_inputs(site_id):
    if site_id == 'birch':
        source = read('birch-april15-21-search.json')
        reports = []
        for r in source['reviewed']:
            reports.append({'at': r['publishedAt'], 'platform': platform(r['sourceUrl']),
                            'label': r['sourceLabel'] + ' · ' + r['hazard'], 'detail': r['summary'],
                            'scope': r['scope'], 'url': r['sourceUrl'], 'asset': r.get('assetId'),
                            'point': r.get('sceneCoordinates'), 'radius': r.get('sceneUncertaintyM')})
    else:
        source = read('armley-replay.json')
        reports = []
        for r in source['reports']:
            if r['kind'] == 'social' or r.get('scene'):
                scene = r.get('scene') or {}
                reports.append({'at': r['publishedAt'],
                                'platform': platform(r['sourceUrl']) if r['kind'] == 'social' else 'News',
                                'label': r['title'], 'detail': r['summary'], 'scope': r['scope'],
                                'url': r['sourceUrl'], 'asset': r.get('assetId'),
                                'point': scene.get('coordinates'), 'radius': scene.get('uncertaintyMetres')})
    start, end = stamp(source['startAt']), stamp(source['endExclusive'])
    unique = {}
    for r in sorted(reports, key=lambda r: stamp(r['at'])):
        if r['platform'] and start <= stamp(r['at']) < end:
            unique.setdefault(r['url'], r)
    return start, end, list(unique.values())


def eligible(report, crossing, polygon, tolerance, site_id):
    if report['platform'] not in ('Facebook', 'X'):
        return False
    if report['scope'] == 'crossing' and report.get('asset') == crossing.get('sourceId') and report.get('asset'):
        return True
    if report['scope'] not in ('located', 'local') or polygon is None:
        return False
    xy = report.get('point')
    radius = report.get('radius')
    if (not isinstance(xy, (tuple, list)) or len(xy) != 2
            or not all(isinstance(n, (float, int)) and math.isfinite(n) for n in xy)
            or abs(xy[0]) > 180 or abs(xy[1]) > 90 or radius is None or radius < 0
            or not math.isfinite(radius) or not point_in_geometry(xy, polygon)):
        return False
    # Reuse each archived study's model tolerance and account for all rings including holes.
    margin = max(radius, tolerance) if site_id == 'birch' else radius + tolerance
    rings = [polygon['coordinates']] if polygon['type'] == 'Polygon' else polygon['coordinates']
    segments = ((a, b) for group in rings for ring in group for a, b in zip(ring, ring[1:]))
    return distance_km(xy, segments) * 1000 > margin


def combined(gauge_status, gauge_at, social_at):
    if gauge_status in ('incomplete', 'active-at-start'):
        return gauge_status, gauge_at, None
    if social_at is not None and (gauge_at is None or social_at < gauge_at):
        gain = (gauge_at - social_at).total_seconds() / 60 if gauge_status == 'flagged' else None
        return 'flagged', social_at, gain
    return gauge_status, gauge_at, 0 if gauge_status == 'flagged' else None


def result_row(site_id, crossing, status, at, mean, threshold, first_social):
    p = crossing['properties']
    name = 'birch' if site_id == 'birch' else p['bridgeId']
    label = ('Birch Creek crossing · MP 99.63–99.66' if site_id == 'birch'
             else f"{name} · MP {p['estimatedMp']:.2f}")
    if p.get('status') == 'unresolved':
        status, at, mean = 'unresolved', None, None
    social_at = stamp(first_social['at']) if first_social else None
    combined_status, combined_at, gain = combined(status, at, social_at)
    if mean is not None:
        gauge_evidence = f'Trailing 24-hour mean {mean:.2f} m³/s against a watch threshold of {threshold:.2f} m³/s.'
    elif status == 'unresolved':
        gauge_evidence = 'The flow path between this structure and the station is unresolved.'
    else:
        gauge_evidence = f'Watch threshold {threshold:.2f} m³/s.'
    social_evidence = 'No reviewed Facebook or X post located a water issue at this crossing or securely inside its upstream area.'
    if first_social:
        social_evidence = first_social['label']
    elif status == 'unresolved':
        social_evidence = 'No verified post identifies this bridge. Its drainage is unresolved.'
    return {'id': name, 'label': label, 'gaugeStatus': status, 'gaugeAt': iso(at),
            'combinedStatus': combined_status, 'combinedAt': iso(combined_at),
            'gainMinutes': gain, 'gaugeMeanM3s': mean, 'gaugeEvidence': gauge_evidence,
            'socialAt': iso(social_at), 'socialUrl': first_social['url'] if first_social else None,
            'socialEvidence': social_evidence}


def context_item(r):
    if r['scope'] in ('regional', 'outside', 'area'):
        reason = {'regional': 'Regional context', 'outside': 'Outside crossing drainage',
                  'area': 'Municipal context'}[r['scope']]
    else:
        reason = 'Approximate highway location' if r['platform'] == 'News' else 'Local report'
    detail = r['detail']
    if r['platform'] == 'News':
        detail += ' Its estimated location spans the B1/B3 drainage boundary. This news item is excluded from the Facebook and X run.'
    return {k: r[k] for k in ('at', 'platform', 'label', 'url')} | {'detail': detail, 'scope': reason}


def section_sources(site_id):
    """Resolve source versions from the same audited archives used by the individual replays."""
    if site_id == 'birch':
        return {r['sourceUrl']: {'at': r['publishedAt'], 'label': r['sourceLabel'] + ' · ' + r['hazard'],
                                'url': r['sourceUrl'], 'platform': platform(r['sourceUrl']),
                                'detail': r['summary'], 'canonicalUrl': r['originalUrl']}
                for r in read('birch-april15-21-search.json')['reviewed']}
    archived = {}
    for r in read('armley-replay.json')['reports']:
        kind = r['kind']
        channel = platform(r['sourceUrl']) if kind == 'social' else {'bulletin': 'WSA', 'news': 'News'}[kind]
        archived[r['id']] = {'at': r['publishedAt'], 'label': r['title'], 'url': r['sourceUrl'],
                             'canonicalUrl': r.get('canonicalUrl', r['sourceUrl']),
                             'platform': channel, 'detail': r['summary'], 'revisions': r.get('revisions', [])}
    return archived


def section_watch(review, sources, start, end):
    """A source's geographic review applies only from its own verified publication or revision."""
    events = []
    for item in review['items']:
        key = item['key']
        source = sources[key]
        when, detail = source['at'], source['detail']
        if 'revisionAt' in item:
            version = next((v for v in source.get('revisions', [])
                            if stamp(v['publishedAt']) == stamp(item['revisionAt'])), None)
            if version is None or stamp(version['publishedAt']) < stamp(when):
                raise ValueError(f'Unverified section-watch source revision: {key}')
            when, detail = version['publishedAt'], version['summary']
        instant = stamp(when)
        if not start <= instant < end:
            continue
        if item['kind'] not in ('outlook', 'advisory', 'local', 'refinement') or type(item['watch']) is not bool:
            raise ValueError(f'Invalid watch classification: {key}')
        if item['kind'] == 'outlook' and item['watch']:
            raise ValueError('Seasonal readiness alone cannot trigger the inspection watch')
        if item['watch'] and not item['affected']:
            raise ValueError(f'An inspection watch requires an affected section: {key}')
        if item['kind'] == 'local' and type(item.get('waterExplicit')) is not bool:
            raise ValueError(f'Local report must distinguish documented water from a closure: {key}')
        events.append({
            'id': key + '@' + when, 'sourceKey': key, 'at': iso(instant), 'label': source['label'], 'detail': detail,
            'platform': source['platform'], 'url': source['url'], 'canonicalUrl': source.get('canonicalUrl', source['url']),
            **{k: item[k] for k in ('kind', 'watch', 'footprint', 'affected')},
            'waterExplicit': item.get('waterExplicit'), 'requiresAdvisory': item.get('requiresAdvisory'),
        })
    events.sort(key=lambda e: stamp(e['at']))
    if len({e['id'] for e in events}) != len(events):
        raise ValueError('Duplicate section-watch source version')
    known_advisories = set()
    for e in events:
        if e['requiresAdvisory'] and e['requiresAdvisory'] not in known_advisories:
            e['watch'] = False
        if e['kind'] == 'advisory' and e['watch']:
            known_advisories.add(e['sourceKey'])
    watched = [e for e in events if e['watch']]
    return {
        'label': review['label'], 'scope': review['scope'], 'events': events,
        'firstPublic': next(iter(watched), None),
        'firstSocial': next((e for e in watched if e['platform'] in ('Facebook', 'X')), None),
        'firstRegional': next((e for e in events if e['affected'] and e['kind'] in ('advisory', 'outlook')), None),
        'firstAdvisory': next((e for e in watched if e['kind'] == 'advisory'), None),
        'firstLocal': next((e for e in events if e['affected'] and e['kind'] == 'local'), None),
        'firstLocalWater': next((e for e in watched if e['kind'] == 'local' and e['waterExplicit']), None),
    }


def section_scenario(gauge_status, gauge_at, first_public):
    public_at = stamp(first_public['at']) if first_public else None
    status, at, gain = combined(gauge_status, gauge_at, public_at)
    # A public report still proves a watch by its publication when missing gauge
    # history prevents recovery of the exact first trigger.
    if public_at is not None and status in ('active-at-start', 'incomplete') and (at is None or public_at < at):
        at, status = public_at, 'incomplete'
    source = None
    if at is not None:
        if at == gauge_at == public_at:
            source = 'both'
        else:
            source = 'public' if at == public_at else 'gauge'
    return {'gaugeStatus': gauge_status, 'gaugeAt': iso(gauge_at), 'combinedStatus': status,
            'combinedAt': iso(at), 'combinedSource': source, 'gainMinutes': gain}


def build_site(site_id, station, flow_rows, daily_rows, review):
    is_birch = site_id == 'birch'
    shape = read(site_id + '-section-drainage.geojson')
    start, end, reports = social_inputs(site_id)
    sources = section_sources(site_id)
    additions = review.get('publicSources', {})
    if sources.keys() & additions.keys():
        raise ValueError('Section source key collides with an existing source')
    inspection = section_watch(review, sources | additions, start, end)
    crossings = [f for f in shape['features'] if f['properties']['kind'] == 'crossing']
    polygons = {f['properties'].get('bridgeId'): f['geometry'] for f in shape['features']
                if f['properties']['kind'] == 'crossing-catchment'}
    tolerance = 37 if is_birch else shape['drainage']['edgeToleranceM']
    first_social = []
    for cross in crossings:
        p = cross['properties']
        first_social.append(next((r for r in reports if eligible(r, p, polygons.get(p.get('bridgeId')),
                                                                  tolerance, site_id)), None))
    daily, counts = seasonal_baseline(daily_rows)
    flow, means = hourly_means(flow_rows)
    sensitivity = []
    cuts = quantiles(daily, n=100, method='inclusive')
    for rank in PERCENTILES:
        threshold = cuts[rank - 1]
        status, at, mean = first_gauge(means, start, end, threshold)
        results = [result_row(site_id, cross, status, at, mean, threshold, social)
                   for cross, social in zip(crossings, first_social, strict=True)]
        earlier = next((r for r in reports if at is not None and stamp(r['at']) < at
                        and r['platform'] in ('Facebook', 'X') and r['scope'] != 'outside'), None)
        earlier_context = None
        if earlier:
            earlier_context = context_item(earlier)
            earlier_context['minutesBeforeGauge'] = round((at - stamp(earlier['at'])).total_seconds() / 60)
        sensitivity.append({'percentile': rank, 'thresholdM3s': threshold, 'status': status,
                            'sectionWatch': section_scenario(status, at, inspection['firstPublic']),
                            'firstAt': iso(at), 'meanM3s': mean, 'crossings': results,
                            'earlierContext': earlier_context})
    in_window = sum(start <= t < end and q is not None for t, q in flow.items())
    hours = int((end - start) / HOUR)
    source = 'the federal station archive' if is_birch else 'the provincial WSA hydrograph'
    coverage = (f'{in_window}/{hours} on-hour discharge readings from {source} in the replay. '
                f'Gauge history checked back to {min(flow).astimezone(CST):%B %-d}. '
                'Historical gauge publication and app receipt times are unknown.')
    if not is_birch:
        coverage += ' WSA supplied provisional values without individual quality flags.'
    return {'id': site_id, 'name': 'Birch Creek' if is_birch else 'Armley',
            'startAt': iso(start), 'endExclusive': iso(end),
            'replayHash': '#birch-section' if is_birch else '#armley-section',
            'station': station, 'gaugeRelation': (
                'The station is about 202 m upstream of the mapped Birch Creek crossing.' if is_birch else
                'B1, B2 and B3 share one downstream Carrot River gauge. A crossing connection for B4 is unresolved.'),
            'gaugeSourceUrl': BIRCH_FLOW_URL if is_birch else read('armley-replay.json')['gauge']['sourceUrl'],
            'baseline': counts | {'sourceUrl': DAILY_URL},
            'coverage': coverage,
            'socialCounts': {k.lower(): sum(r['platform'] == k for r in reports) for k in ('Facebook', 'X')},
            'context': [context_item(r) for r in reports], 'sensitivity': sensitivity, 'sectionWatch': inspection,
            'crossings': next(s['crossings'] for s in sensitivity if s['percentile'] == PRIMARY)}


def build():
    flow = read_csv('gauge-comparison-observations.csv')
    baseline = read_csv('gauge-comparison-baseline.csv')
    reviews = json.loads((PILOT / 'section-watch-evidence.json').read_text())
    sites = []
    for site, station in [('birch', '05MA011'), ('armley', '05KB003')]:
        sites.append(build_site(site, station, [r for r in flow if r['station'] == station],
                                [r for r in baseline if r['station'] == station], reviews[site]))
    for site in sites:
        prior = sorted(reviews[site['id']].get('priorRegionalContexts', []), key=lambda r: stamp(r['at']))
        if any(stamp(row['at']) >= stamp(site['startAt']) for row in prior):
            raise ValueError('Prior regional evidence must precede the search window')
        if prior:
            site['priorRegionalContexts'] = prior
            site['priorRegionalContext'] = prior[0]
    return {'schemaVersion': 1, 'timezone': 'America/Regina', 'rule': {
        'label': 'Spring high-flow watch',
        'description': 'Compare the mean of 24 consecutive on-hour discharge readings with the station’s April–May daily flows from 2020–2023. The primary replay flags the first mean at or above the 90th percentile (inclusive linear interpolation). The 80th and 95th percentiles show sensitivity.',
        'sectionRule': 'Inspect the section when a dated near-term water advisory covers its drainage region or a local water disruption is reported in an overlapping area. Municipal closures with an unspecified cause can support a contemporaneous water advisory. The combined watch takes the earlier public or gauge signal.',
        'socialRule': 'The combined run keeps the same gauge rule and can flag earlier when a reviewed Facebook or X post identifies the crossing or a water issue securely inside its mapped upstream area. It uses the public post time.'},
        'notes': [
            'This retrospective watch was defined for the comparison. The historical app had no default gauge alert. Times represent measurements or public posts; delivery and rail impact times are unknown.',
            'If a gauge watch is active at the opening of the replay, the calculation follows that continuous episode back to the last known below-threshold hour. Social coverage begins at each dated search window and covers only reviewed public posts.',
            'Daily reference flows exclude ice-qualified, partial and missing days. Official estimates and valid zero flows are retained. Both the source archive snapshot and the terrain boundaries used here were published after the events.',
            'A social gain is the difference between the two reconstructed first flags. Earlier regional advisories, municipal reports, news and reshares can inform a reviewer without advancing a crossing-specific flag.'],
        'sites': sites}


if __name__ == '__main__':
    OUTPUT.write_text(json.dumps(build(), indent=2, ensure_ascii=False, allow_nan=False) + '\n')
