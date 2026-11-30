"""Extract the fixed comparison inputs from public source downloads and the station archives."""
import argparse
import csv
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
import math
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from refresh_water_coverage import parse_wsa_hydrograph

START = datetime(2026, 3, 1, 6, tzinfo=timezone.utc)
ENDS = {'05MA011': datetime(2026, 4, 25, 6, tzinfo=timezone.utc),
        '05KB003': datetime(2026, 5, 8, 6, tzinfo=timezone.utc)}


def iso(time):
    return time.isoformat(timespec='seconds').replace('+00:00', 'Z')


def birch_observations(raw):
    records = {}
    for row in csv.DictReader(raw.splitlines(), skipinitialspace=True):
        if row['ID'] != '05MA011' or row['Parameter/Paramètre'] != '47':
            raise ValueError('Unexpected station or parameter')
        time = datetime.fromisoformat(row['Date'].replace('Z', '+00:00'))
        if time.minute or time.second:
            continue
        if time in records:
            raise ValueError('Duplicate Birch discharge reading')
        if row['Approval/Approbation'] != 'Provisional/Provisoire' or any(row[field] for field in (
            'Qualifier/Qualificatif', 'Symbol/Symbole', 'Grade/Classification', 'Qualifiers/Qualificatifs'
        )):
            raise ValueError('Review the instrument or quality flags before extending this fixed extract')
        value = row['Value/Valeur']
        if value and not math.isfinite(float(value)):
            raise ValueError('Non-finite Birch discharge')
        records[time] = (value, 'unflagged' if value else 'missing')
    return records


def armley_observations(raw):
    rows, _ = parse_wsa_hydrograph(raw, '05KB003', ENDS['05KB003'])
    return {datetime.fromisoformat(row['time'].replace('Z', '+00:00')):
            (row['dischargeM3s'], 'quality_unknown' if row['dischargeM3s'] is not None else 'missing')
            for row in rows}


def fixed_csv(name, header, rows, expected):
    output = io.StringIO()
    writer = csv.writer(output, lineterminator='\n')
    writer.writerow(header)
    writer.writerows(rows)
    data = output.getvalue().encode('utf-8')
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f'Extract differs from the fixed archive. Review source coverage and revisions for {name}.')
    (HERE / name).write_bytes(data)

def main(birch_csv, armley_html):
    sources = {'05MA011': birch_observations(birch_csv.read_text(encoding='utf-8-sig')),
               '05KB003': armley_observations(armley_html.read_text(encoding='utf-8'))}
    hourly, daily = [], []
    for station, source in sources.items():
        time = START
        while time < ENDS[station]:
            value, qualifier = source.get(time, ('', 'missing'))
            hourly.append([station, iso(time), value, qualifier])
            time += timedelta(hours=1)

        archived = json.loads((ROOT / f'public/data/history/{station}.json').read_text())
        for row in archived['daily']:
            day = row['date']
            if '2020' <= day[:4] <= '2023' and day[5:7] in ('04', '05'):
                daily.append([station, day, row['dischargeM3s'], row.get('dischargeQualifier', '')])

    fixed_csv('gauge-comparison-observations.csv', ['station', 'at', 'flowM3s', 'qualifier'], hourly,
              '165f040bcb8e0506df74410323240a802d950c07d6cd34ea88f201812581944e')
    fixed_csv('gauge-comparison-baseline.csv', ['station', 'date', 'flowM3s', 'qualifier'], daily,
              'e461a98ee035827b7633f5cefd0d3268bd293c4a40ae8753f9b082f94f3c927a')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('birch_csv', type=Path)
    parser.add_argument('armley_html', type=Path)
    args = parser.parse_args()
    main(args.birch_csv, args.armley_html)
