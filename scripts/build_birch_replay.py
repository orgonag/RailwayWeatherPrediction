"""Build the fixed April 21 CST gauge replay from WSC's public five-minute CSV."""
import argparse
import csv
import io
import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
START = datetime(2026, 4, 21, 6, tzinfo=timezone.utc)
END = START + timedelta(days=1)
STATION = '05MA011'
URL = 'https://wateroffice.ec.gc.ca/services/real_time_data/csv/inline?' + urlencode([
    ('stations[]', STATION), ('parameters[]', '46'), ('parameters[]', '47'),
    ('start_date', '2026-04-21 06:00:00'), ('end_date', '2026-04-22 05:55:00'),
])


def build(raw):
    samples = {}
    for row in csv.reader(io.StringIO(raw.lstrip('\ufeff'))):
        if len(row) < 7 or row[0] != STATION or row[2] not in ('46', '47'):
            continue
        time = datetime.fromisoformat(row[1].replace('Z', '+00:00'))
        if not START <= time < END:
            continue
        reading = samples.setdefault(row[1], {'at': row[1], 'level': None, 'flow': None})
        key = 'flow' if row[2] == '47' else 'level'
        if reading[key] is not None:
            raise ValueError(f'Duplicate {key} at {row[1]}')
        if not row[3]:
            continue
        value = float(row[3])
        if not math.isfinite(value):
            raise ValueError('Invalid gauge value')
        reading[key] = value
    if not any(r['flow'] is not None for r in samples.values()):
        raise ValueError('No eligible flow measurements')
    return {'station': STATION, 'date': '2026-04-21', 'timezone': 'America/Regina',
            'sourceUrl': URL, 'status': 'Provisional archive', 'firstSeenAt': None,
            'readings': [samples[t] for t in sorted(samples)]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--csv', type=Path, help='Previously downloaded WSC CSV')
    args = parser.parse_args()
    raw = args.csv.read_text(encoding='utf-8-sig') if args.csv else urlopen(URL, timeout=45).read().decode('utf-8-sig')
    archive = build(raw)
    (ROOT / 'public/data/birch-april21-gauge.json').write_text(json.dumps(archive, separators=(',', ':')) + '\n')
