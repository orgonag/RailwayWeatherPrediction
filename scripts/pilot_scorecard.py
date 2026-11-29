"""Compare public-only and social-assisted replay with the same timing and geography."""
import argparse
import json
from datetime import date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]


def precise(value):
    if not value or len(value) == 10:
        return None
    stamp = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if stamp.tzinfo is None:
        raise ValueError('Exact times require an explicit UTC offset')
    return stamp


def replay_window(window, evidence, zone, with_social):
    """A day-only source is known by day-end and cannot establish hourly lead."""
    start = datetime.combine(date.fromisoformat(window['from']), time.min, zone)
    end = datetime.combine(date.fromisoformat(window['through']) + timedelta(days=1), time.min, zone)
    layers = {'public', 'social', 'local-news'} if with_social else {'public'}
    signals = []
    for item in evidence:
        if item['basin'] != window['basin'] or item['layer'] not in layers:
            continue
        published = item['published']
        if not published or item['relevance'] not in {'regional', 'nearby', 'verified-crossing'}:
            continue
        stamp = precise(published) or datetime.combine(date.fromisoformat(published), time.max, zone)
        if start <= stamp < end:
            signals.append((stamp, item))
    distinct = {}
    for _, item in sorted(signals, key=lambda pair: pair[0]):
        distinct.setdefault(item['id'], item)
    signals = list(distinct.values())
    impact = precise(window.get('firstImpactAt')) if window['outcome'] == 'verified-impact' else None
    crossing = [item for item in signals if item['relevance'] == 'verified-crossing']
    timed = [precise(item['published']) for item in crossing if len(item['published']) > 10]
    first = min(timed, default=None)
    # An earlier date-only signal prevents a precise claim about the first signal.
    days_only = [date.fromisoformat(item['published']) for item in crossing if len(item['published']) == 10]
    if first and any(day <= first.astimezone(zone).date() for day in days_only):
        first = None
    complete = window['archiveComplete']
    missed = None
    if impact:
        local_impact_day = impact.astimezone(zone).date()
        if any(t < impact for t in timed) or any(day < local_impact_day for day in days_only):
            missed = False
        elif complete and local_impact_day not in days_only:
            missed = True
    return {
        'firstPubliclyAvailableContext': signals[0]['published'] if signals else None,
        'evidence': [item['id'] for item in signals],
        'localContext': [item['id'] for item in signals if item['layer'] == 'local-news'],
        'firsthandCandidates': [item['id'] for item in signals if item['layer'] == 'social'],
        'firstDocumentedCrossingSignalAt': first.isoformat() if first else None,
        'historicalLeadHours': (round((impact - first).total_seconds() / 3600, 2)
                                if complete and impact and first and first < impact else None),
        'missedBeforeImpact': missed,
        'quietDayFalseFlags': len(crossing) if complete and window['outcome'] == 'verified-quiet' else None,
    }


def score(spec):
    zone = ZoneInfo(spec['timeZone'])
    results = []
    for window in spec['windows']:
        base = replay_window(window, spec['evidence'], zone, False)
        combined = replay_window(window, spec['evidence'], zone, True)
        a, b = base['historicalLeadHours'], combined['historicalLeadHours']
        results.append({
            **window, 'publicOnly': base, 'withLocalReports': combined,
            'additionalLeadHours': round(b - a, 2) if window['archiveComplete'] and a is not None and b is not None else None,
        })
    return {'rulesVersion': spec['rulesVersion'], 'timeZone': spec['timeZone'], 'windows': results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, default=ROOT / 'research/pilot/replay.json')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    output = json.dumps(score(json.loads(args.input.read_text())), indent=2) + '\n'
    if args.output:
        args.output.write_text(output)
    else:
        print(output, end='')


if __name__ == '__main__':
    main()
