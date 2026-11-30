"""Build the fixed April 28–May 7, 2026 Armley archive from the WSA hourly chart."""
import argparse
import csv
import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile

from refresh_water_coverage import fetch, parse_wsa_hydrograph

ROOT = Path(__file__).resolve().parents[1]
START = datetime(2026, 4, 28, 6, tzinfo=timezone.utc)
END = datetime(2026, 5, 8, 6, tzinfo=timezone.utc)
STATION = '05KB003'
URL = 'https://www.wsask.ca/hydrographs/05KB003-hrly.html'
LEDGER = ROOT / 'research/tisdale/replay-reports.json'
FLOW_CSV = ROOT / 'research/tisdale/armley-hourly-flow.csv'
OUTPUT = ROOT / 'public/data/armley-replay.json'


def iso(at):
    return at.isoformat().replace('+00:00', 'Z')


def chart_readings(html):
    rows, _ = parse_wsa_hydrograph(html, STATION, END)
    readings = []
    for row in rows:
        at = datetime.fromisoformat(row['time'].replace('Z', '+00:00'))
        if START <= at < END:
            readings.append({'at': iso(at), 'flow': row['dischargeM3s'], 'level': row['levelM']})

    return readings


def csv_readings(path):
    readings = []
    with path.open(encoding='utf-8', newline='') as source:
        for row in csv.DictReader(source):
            if row['station'] != STATION or row['source_url'] != URL:
                raise ValueError('Unexpected gauge in the archived Armley CSV')
            at = datetime.fromisoformat(row['utc_time'].replace('Z', '+00:00'))
            readings.append({'at': iso(at), 'flow': float(row['provisional_discharge_m3_s']), 'level': None})
    return readings


def build(readings, reports):
    # WSA's chart is a rolling publication. Reject partial or changed series before
    # replacing the complete fixed archive. Historical readings can be revised.
    expected_hours = [iso(START + timedelta(hours=i)) for i in range((END - START).days * 24)]
    if [r['at'] for r in readings] != expected_hours or any(
            r['flow'] is None or not math.isfinite(r['flow']) for r in readings):
        raise ValueError('Chart lacks a complete hourly flow series for the Armley study window')
    has_stage = any(r['level'] is not None for r in readings)
    return {
        'startAt': iso(START), 'endExclusive': iso(END), 'timezone': 'America/Regina',
        'gauge': {
            'station': STATION, 'name': 'Carrot River near Armley', 'sourceUrl': URL,
            'status': 'Provisional WSA hourly observations',
            'stageAvailability': ('Some gauge height measurements are available in this archive.'
                                  if has_stage else 'Gauge height is unavailable for this period.'),
            'readings': readings,
        },
        'reports': reports,
        'notes': [
            'Saskatchewan uses CST (UTC−6). Reports enter the replay at their public release time. The historical app receipt and gauge publication delays are unknown.',
            'The Armley gauge measures river flow in m³/s downstream of the railway. Its readings provide river context for all the crossings.',
            'The original-post search covered public municipal pages, a highway group, and the provincial water agency. The agency shared its advisory map on X. Private posts and unindexed material may be missing.',
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument('--hydrograph', type=Path, help='Read directly from a downloaded WSA station chart')
    source.add_argument('--fetch', action='store_true', help='Read from the current WSA public station chart')
    args = parser.parse_args()
    if args.hydrograph:
        readings = chart_readings(args.hydrograph.read_text(encoding='utf-8'))
    elif args.fetch:
        readings = chart_readings(fetch(URL)[0].decode('utf-8'))
    else:
        readings = csv_readings(FLOW_CSV)
    archive = build(readings, json.loads(LEDGER.read_text(encoding='utf-8')))
    with NamedTemporaryFile('w', dir=OUTPUT.parent, suffix='.tmp', encoding='utf-8', delete=False) as temp:
        json.dump(archive, temp, separators=(',', ':'), ensure_ascii=False, allow_nan=False)
        temp.write('\n')
    path = Path(temp.name)
    path.chmod(0o644)
    path.replace(OUTPUT)


if __name__ == '__main__':
    main()
