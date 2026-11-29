"""Record what was actually served by one Pages deployment, without archiving posts."""
import argparse
import hashlib
import json
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen


def receipt(status, social, release, run_id, verified_at):
    if str(status['runId']) != str(run_id) or status['release'] != release:
        raise ValueError('Public site belongs to another release or refresh')
    if social.get('pilot') != 'birch-elfros' or social.get('schemaVersion') != 1:
        raise ValueError('Unexpected pilot data')
    if not isinstance(social['reports'], list) or not isinstance(social['sources'], list):
        raise ValueError('Invalid pilot data lists')
    observed = datetime.fromisoformat(verified_at.replace('Z', '+00:00'))
    items = []
    for report in social['reports']:
        if not re.fullmatch(r'[a-f0-9]{24}', report['id']):
            raise ValueError('Unexpected report identifier')
        published = datetime.fromisoformat(report['publishedAt'].replace('Z', '+00:00'))
        if not observed - timedelta(days=7) <= published <= observed:
            continue
        # The archive contains no identity, link, text, media or location beyond the pilot.
        revision = json.dumps([report['location'], report['hazard']], ensure_ascii=False).encode()
        items.append({**{key: report[key] for key in ('id', 'firstSeenAt', 'publishedAt')},
                      'revision': hashlib.sha256(revision).hexdigest()[:16]})
    return {
        'schemaVersion': 1, 'pilot': 'birch-elfros', 'runId': str(run_id),
        'release': release, 'verifiedPublicAt': verified_at,
        'feeds': {key: {'state': feed['state'], 'dataAt': feed.get('dataAt')}
                  for key, feed in status['feeds'].items()},
        'collectorCheckedAt': social['checkedAt'],
        'sources': [{'id': item['id'], 'status': item['status'], 'candidatesChecked': item.get('candidatesChecked'),
                     'checkedAt': item['checkedAt'], 'lastSuccessAt': item.get('lastSuccessAt')}
                    for item in social['sources']],
        'reports': items,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', required=True)
    parser.add_argument('--release', required=True)
    parser.add_argument('--run-id', required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()

    def read(name):
        url = args.site.rstrip('/') + '/data/' + name + '?pilotrun=' + quote(args.run_id, safe='')
        request = Request(url, headers={'User-Agent': 'RailwayWeatherPrediction publication check'})
        with urlopen(request, timeout=20) as response:
            return response.read()

    status = json.loads(read('feed-status.json'))
    social_data = read('local-reports.json')
    checksum = hashlib.sha256(social_data).hexdigest()
    if checksum != status['files'].get('local-reports.json'):
        raise ValueError('Public local reports do not match the verified release')
    result = receipt(status, json.loads(social_data), args.release, args.run_id,
                     datetime.now(timezone.utc).isoformat())
    result['reportsFileSha256'] = checksum
    result['workflowEvent'] = os.environ.get('GITHUB_EVENT_NAME')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2) + '\n')


if __name__ == '__main__':
    main()
