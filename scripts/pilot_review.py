"""Summarize archived post-deployment checks in a UTC review window."""
import argparse
import io
import json
import re
import subprocess
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path


def stamp(value):
    dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if dt.tzinfo is None:
        raise ValueError('Date needs a UTC offset')
    return dt


def published_receipts(repository, start):
    """Only read receipts produced by the Pages workflow on the default branch."""
    endpoint = 'repos/' + repository + '/actions/workflows/pages.yml/runs'
    params = ['-f', 'branch=main', '-f', 'status=success', '-f', 'per_page=100',
              '-f', 'created=>=' + (start - timedelta(days=1)).date().isoformat()]
    pages = json.loads(subprocess.check_output(['gh', 'api', '-X', 'GET', '--paginate',
                                               '--slurp', endpoint, *params]))
    for page in pages:
        for run in page['workflow_runs']:
            run_id = run['id']
            archives = json.loads(subprocess.check_output(
                ['gh', 'api', f'repos/{repository}/actions/runs/{run_id}/artifacts?per_page=100']))
            for entry in archives['artifacts']:
                label = re.fullmatch(r'pilot-delivery-([0-9]+)-([0-9]+)', entry['name'])
                if entry['expired'] or not label or int(label[1]) != run_id:
                    continue
                if entry['size_in_bytes'] > 2_000_000:
                    raise ValueError('Pilot archive is unexpectedly large')
                raw = subprocess.check_output(['gh', 'api', f'repos/{repository}/actions/artifacts/{entry["id"]}/zip'])
                with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                    info = archive.getinfo('pilot-delivery.json')
                    if info.file_size > 2_000_000:
                        raise ValueError('Pilot receipt is unexpectedly large')
                    item = json.loads(archive.read(info))
                if item['release'] != run['head_sha'] or item['runId'] != f'{run_id}-{label[2]}':
                    raise ValueError('Receipt does not belong to its deployment')
                item['workflowEvent'] = run['event']
                yield item


def review(receipts, start, end):
    if start >= end:
        raise ValueError('The end of the review must follow its start')
    runs = {}
    for item in receipts:
        if item.get('schemaVersion') != 1 or item.get('pilot') != 'birch-elfros':
            raise ValueError('Unexpected delivery check')
        published = stamp(item['verifiedPublicAt'])
        if start <= published < end:
            key = str(item['runId'])
            if key not in runs or published < stamp(runs[key]['verifiedPublicAt']):
                runs[key] = item
    sources = defaultdict(Counter)
    checks = set()
    scans = Counter()
    first_public_check = {}
    scheduled_runs = {}
    public_feed_states = defaultdict(Counter)
    for item in sorted(runs.values(), key=lambda row: stamp(row['verifiedPublicAt'])):
        observed = stamp(item['verifiedPublicAt'])
        if item.get('workflowEvent') == 'schedule':
            workflow_run = str(item['runId']).split('-')[0]
            scheduled_runs.setdefault(workflow_run, item['verifiedPublicAt'])
        for source in item['sources']:
            key = (source['id'], source['checkedAt'])
            if source['checkedAt'] and start <= stamp(source['checkedAt']) < end and key not in checks:
                sources[source['id']][source['status']] += 1
                if source.get('candidatesChecked') is not None:
                    scans[source['id']] += source['candidatesChecked']
                checks.add(key)
        for key, feed in item['feeds'].items():
            public_feed_states[key][feed['state']] += 1
        for report in item['reports']:
            seen = stamp(report['firstSeenAt'])
            if seen <= observed:
                versions = first_public_check.setdefault(report['id'], {})
                revision = report.get('revision', 'original') + '@' + report['firstSeenAt']
                versions.setdefault(revision, {
                    'firstSeenAt': report['firstSeenAt'], 'publishedAt': report['publishedAt'],
                    'verifiedPublicBy': item['verifiedPublicAt'],
                    'firstSeenWithinWindow': seen >= start,
                    'minutesFromCollectionToPublicCheck': (round((observed - seen).total_seconds() / 60, 1)
                                                           if seen >= start else None),
                })
    return {
        'startInclusive': start.isoformat(), 'endExclusive': end.isoformat(),
        'deploymentsVerified': len(runs), 'distinctSourceChecks': dict(sources),
        'independentScheduledDeployments': len(scheduled_runs),
        'lastTwoScheduledChecks': [{'runId': key, 'verifiedPublicAt': when}
                                   for key, when in list(scheduled_runs.items())[-2:]],
        'feedEntriesExaminedAcrossChecks': dict(scans),
        'deploymentsByFeedState': dict(public_feed_states),
        'distinctVisibleReports': len(first_public_check), 'reports': first_public_check,
        'confirmedRailImpactLeadHours': None, 'reviewMinutes': None,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('receipts', nargs='?', type=Path, help='Directory containing downloaded pilot-delivery.json files')
    parser.add_argument('--github', help='Read public delivery artifacts for owner/repository')
    parser.add_argument('--end', help='Exclusive UTC window end, defaults to now')
    parser.add_argument('--days', type=int, default=30)
    args = parser.parse_args()
    end = stamp(args.end) if args.end else datetime.now(timezone.utc)
    if bool(args.github) == bool(args.receipts):
        parser.error('Choose a receipt directory or --github')
    start = end - timedelta(days=args.days)
    captures = (published_receipts(args.github, start) if args.github else
                (json.loads(path.read_text()) for path in args.receipts.rglob('pilot-delivery.json')))
    print(json.dumps(review(captures, start, end), indent=2))


if __name__ == '__main__':
    main()
