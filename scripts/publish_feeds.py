"""Restore the published data, refresh independent feeds, and verify the actual Pages release."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import Request, urlopen

from open_meteo import read_retry_at, save_retry_at
from refresh_water_coverage import atomic_json

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'public/data'
STATUS = 'feed-status.json'


@dataclass(frozen=True)
class Feed:
    label: str
    script: str
    outputs: tuple
    args: tuple = ()
    timeout: int = 240


FEEDS = {
    'warnings': Feed('Official warnings', 'refresh_warnings.py', ('warnings.json',)),
    'social': Feed('Local reports', 'refresh_social.py', ('local-reports.json',)),
    'federalForecasts': Feed('ECCC area forecasts', 'refresh_official_forecasts.py', ('official-forecasts.json',)),
    'weather': Feed('Corridor forecasts', 'refresh_weather.py', ('weather.json',)),
    'temperatures': Feed('Station observations', 'refresh_temperature_observations.py', ('temperature-observations.json', 'temperature-history'), timeout=480),
    'outlooks': Feed('Station outlooks', 'refresh_temperature_forecast.py', ('temperature-forecast.json',)),
    'maps': Feed('Weather maps and radar', 'refresh_map_layers.py', ('map-layers.json',), ('--skip-snow',)),
    'snow': Feed('Basin snow water', 'refresh_map_layers.py', ('basin-snow.json',), ('--snow-only',)),
    'gauges': Feed('Stream gauges', 'refresh_water_coverage.py', ('gauges.json', 'water-coverage.json', 'hydrology.json', 'history'), ('--reuse-catalogue',), 900),
}
STATIC_BOUNDARIES = 'gauge-catchments.geojson'
DYNAMIC = {name for feed in FEEDS.values() for name in feed.outputs} | {STATIC_BOUNDARIES}


def utc():
    return datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def allowed(name):
    return name in DYNAMIC and '.' in name or bool(re.fullmatch(r'(?:history|temperature-history)/[A-Za-z0-9_-]+\.json', name))


def file_manifest(directory):
    files = {}
    for name in DYNAMIC:
        path = directory / name
        for item in sorted(path.glob('*.json')) if path.is_dir() else [path]:
            if item.is_file():
                key = item.relative_to(directory).as_posix()
                if not allowed(key):
                    raise ValueError(f'Unexpected data file: {key}')
                files[key] = digest(item.read_bytes())
    return files


def download(site, name, version):
    if not (allowed(name) or name == STATUS):
        raise ValueError(f'Unexpected published file: {name}')
    url = site.rstrip('/') + '/data/' + quote(name) + '?release=' + quote(version, safe='')
    req = Request(url, headers={'User-Agent': 'RWP Pages release verification', 'Accept': 'application/json'})
    with urlopen(req, timeout=25) as response:
        content = response.read(25_000_001)
    if len(content) > 25_000_000:
        raise ValueError(f'Published file too large: {name}')
    json.loads(content)
    return content


def bootstrap(site, data, run_id):
    """Upgrade a pre-manifest Pages deployment without resetting live feeds to checked-in snapshots."""
    try:
        remote_weather = download(site, 'weather.json', run_id)
    except HTTPError as error:
        if error.code == 404:
            print('No published data yet; starting from the repository snapshots.')
            return
        raise
    def seed(name):
        try:
            raw = remote_weather if name == 'weather.json' else download(site, name, run_id)
        except HTTPError as error:
            if error.code == 404:
                return  # A new feed can be present only in this release.
            raise
        remote = json.loads(raw)
        target = data / name
        local = json.loads(target.read_bytes())
        def acquired(payload):
            return newest(payload.get(k) for k in ('checkedAt', 'fetchedAt', 'historyFetchedAt'))
        remote_at, local_at = acquired(remote), acquired(local)
        if remote_at and (local_at is None or remote_at > local_at):
            target.write_bytes(raw)
    with ThreadPoolExecutor(max_workers=4) as jobs:
        list(jobs.map(seed, sorted(file_manifest(data))))
    print('Seeded newer public snapshots from the preceding pre-manifest deployment.')


def restore(site, data, run_id):
    try:
        raw = download(site, STATUS, run_id)
    except HTTPError as error:
        if error.code != 404:
            raise
        bootstrap(site, data, run_id)
        return {}
    manifest = json.loads(raw)
    if manifest.get('schemaVersion') != 1 or not isinstance(manifest.get('files'), dict) or not manifest['files']:
        raise ValueError('Invalid or unsupported published data manifest')
    def restore_one(item):
        name, expected = item
        if not allowed(name) or not re.fullmatch('[0-9a-f]{64}', expected):
            raise ValueError('Invalid file entry in published manifest')
        target = data / name
        if target.exists() and digest(target.read_bytes()) == expected:
            return
        content = download(site, name, manifest['runId'])
        if digest(content) != expected:
            raise ValueError(f'Previous release checksum mismatch for {name}')
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    with ThreadPoolExecutor(max_workers=4) as jobs:
        list(jobs.map(restore_one, manifest['files'].items()))
    print(f"Restored published records from {manifest['runId']}.")
    return manifest


def timestamp(value):
    if value is None:
        return None
    date = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if date.tzinfo is None:
        raise ValueError('Unzoned feed timestamp')
    return date.astimezone(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')


def newest(values):
    return max((timestamp(value) for value in values if value), default=None)


def content_status(key, payload):
    """Measure the underlying observation, analysis or acquisition date independently from our check time."""
    errors = bool(payload.get('errors'))
    if key == 'social':
        sources = payload['sources']
        healthy = sum(s['status'] == 'ok' for s in sources)
        if payload['schemaVersion'] != 1 or not isinstance(payload['reports'], list) or not sources:
            raise ValueError('Invalid local reports')
        return ('updated' if healthy == len(sources) else 'partial' if healthy else 'unavailable',
                timestamp(payload.get('lastSuccessAt')), 'source check')
    if key == 'warnings':
        if not isinstance(payload['alerts'], list) or len(payload['bounds']) != 4:
            raise ValueError('Invalid warning feed')
        return 'updated', timestamp(payload['fetchedAt']), 'bulletin check'
    if key == 'federalForecasts':
        fetched = timestamp(payload['fetchedAt'])
        issues = (timestamp(f.get('issuedAt')) for f in payload['forecasts'])
        date = max((issue for issue in issues if issue and issue <= fetched), default=None)
        if not date:
            raise ValueError('No dated ECCC area forecasts')
        return 'partial' if errors else 'updated', date, 'latest ECCC forecast issue'
    if key in {'weather', 'outlooks'}:
        values = payload['points' if key == 'weather' else 'stations'].values()
        date = newest(p.get('fetchedAt') for p in values)
        basis = 'forecast retrieval'
    elif key == 'temperatures':
        stations = payload['stations']
        date = newest(s.get('observedAt') for s in stations)
        if not stations or all('retained dated observation after refresh failure' in s['quality'] or s['quality'].startswith('Observation unavailable:') for s in stations):
            raise ValueError('No station responded successfully')
        basis = 'latest station observation'
    elif key == 'maps':
        date = newest(p.get('fetchedAt', payload['fetchedAt']) for p in payload['products'].values() if p.get('status') == 'available')
        basis = 'map catalogue retrieval'
    elif key == 'snow':
        date = newest(b.get('time') for b in payload['basins'] if b.get('sweMm') is not None)
        basis = 'latest snow analysis'
    else:
        gauges = payload['gauges']
        if not gauges:
            raise ValueError('Empty gauge catalogue')
        date = newest(g.get('time') for g in gauges)
        errors = bool(payload.get('refreshErrors'))
        if payload.get('checkedStations') == 0:
            raise ValueError('No gauge source returned current observations or a valid empty response')
        basis = 'latest gauge observation'
    return 'partial' if errors else 'updated', date, basis


def copy_outputs(source, dest, names):
    for name in names:
        path = source / name
        if path.is_dir():
            shutil.copytree(path, dest / name)
        elif path.exists():
            shutil.copy2(path, dest / name)


def refresh_one(key, feed, data, previous, slow=False, execute=subprocess.run, validate=None):
    path = data / feed.outputs[0]
    args = list(feed.args)
    if key == 'temperatures' and slow:
        args.append('--history')
    if key == 'gauges' and not slow:
        args.append('--current-only')
    with tempfile.TemporaryDirectory() as temp:
        backup = Path(temp)
        copy_outputs(data, backup, feed.outputs)
        state, date, basis = 'unavailable', None, None
        last_success = previous.get('lastSuccessAt')
        try:
            env = os.environ.copy()
            if key != 'social':
                for name in ('RWP_X_BEARER_TOKEN', 'RWP_FACEBOOK_PAGE_TOKEN'):
                    env.pop(name, None)
            result = execute([sys.executable, str(ROOT/'scripts'/feed.script), *args], env=env,
                             timeout=(feed.timeout * 2 if slow else feed.timeout), check=False)
            state, date, basis = content_status(key, json.loads(path.read_bytes()))
            unchanged = (backup / path.name).exists() and path.read_bytes() == (backup / path.name).read_bytes()
            if result.returncode and (unchanged or key not in {'weather', 'outlooks', 'social'}):
                raise ValueError(f'Command exited {result.returncode}')
            if key in {'outlooks', 'weather'} and state == 'partial' and (backup / path.name).exists():
                old_date = content_status(key, json.loads((backup / path.name).read_bytes()))[1]
                if date == old_date:
                    raise ValueError('No newly acquired forecasts in partial response')
            if validate:
                validate()
            if state in {'updated', 'partial'}:
                last_success = utc()
        except (OSError, ValueError, KeyError, TypeError, IndexError, subprocess.SubprocessError) as error:
            print(f'{key}: retaining previous validated data ({error})', flush=True)
            for name in feed.outputs:
                target = data / name
                if target.is_dir():
                    shutil.rmtree(target)
                else:
                    target.unlink(missing_ok=True)
            copy_outputs(backup, data, feed.outputs)
            state, date, basis = 'unavailable', None, None
            if path.exists():
                try:
                    old_state, date, basis = content_status(key, json.loads(path.read_bytes()))
                    if old_state != 'unavailable':
                        state = 'retained'
                except (ValueError, KeyError, TypeError, IndexError):
                    # An explicitly empty bootstrap feed can have no usable records yet.
                    pass
    record = dict(label=feed.label, state=state, checkedAt=utc(), lastSuccessAt=last_success,
                  dataAt=date, dataTimeBasis=basis, expectedIntervalHours=3)
    print(f'{key}: {state}, source date {date}', flush=True)
    return record


def validate_data():
    subprocess.run([sys.executable, str(ROOT / 'scripts/validate_data.py')], cwd=ROOT, check=True,
                   stdout=subprocess.DEVNULL, timeout=120)


def refresh(args):
    restored = restore(args.site, DATA, args.run_id) if args.site else {}
    retry = restored.get('openMeteoRetryAt')
    if retry and timestamp(retry) > utc():
        save_retry_at(datetime.fromisoformat(retry))
    validate_data()
    records = {}
    for key, feed in FEEDS.items():
        records[key] = refresh_one(key, feed, DATA, restored.get('feeds', {}).get(key, {}), args.slow,
                                   validate=validate_data)
    if args.slow:
        refresh_boundaries()
    validate_data()
    manifest = dict(schemaVersion=1, release=args.release, runId=args.run_id, checkedAt=utc(),
                    feeds=records, files=file_manifest(DATA))
    retry_at = read_retry_at()
    if retry_at and retry_at > datetime.now(timezone.utc):
        manifest['openMeteoRetryAt'] = retry_at.isoformat()
    atomic_json(DATA / STATUS, manifest)


def refresh_boundaries():
    target = DATA / STATIC_BOUNDARIES
    previous = target.read_bytes()
    try:
        subprocess.run([sys.executable, str(ROOT/'scripts/refresh_gauge_catchments.py')], check=True, timeout=180)
        validate_data()
    except (subprocess.SubprocessError, OSError) as error:
        target.write_bytes(previous)
        print(f'Retained published gauge catchment geometry: {error}')


def verify(args):
    for attempt in range(6):
        try:
            status = json.loads(download(args.site, STATUS, args.run_id))
            if status['runId'] != args.run_id or status['release'] != args.release or not status['feeds']:
                raise ValueError('Public release identity is not yet visible')
            for key, feed in FEEDS.items():
                name = feed.outputs[0]
                if name not in status['files'] and status['feeds'][key]['state'] == 'unavailable':
                    continue
                if digest(download(args.site, name, args.run_id)) != status['files'][name]:
                    raise ValueError(f'Published checksum mismatch for {name}')
            print(f'Verified release {args.release} run {args.run_id} and its public data at {args.site}')
            return
        except (OSError, ValueError, KeyError):
            if attempt == 5:
                raise
            time.sleep(12)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('refresh', 'verify'))
    parser.add_argument('--site')
    parser.add_argument('--release', required=True)
    parser.add_argument('--run-id', required=True)
    parser.add_argument('--slow', action='store_true', help='Also refresh archived daily records and catchment outlines.')
    args = parser.parse_args()
    if args.site and urlsplit(args.site).scheme not in {'https', 'http'}:
        parser.error('Invalid site URL')
    if args.command == 'verify' and not args.site:
        parser.error('verify requires --site')
    (refresh if args.command == 'refresh' else verify)(args)
