#!/usr/bin/env python3
"""Cache seven-day model outlooks at actual weather-station locations.

These are forecasts, stored separately from measured station temperatures.
Eight UTC days plus yesterday cover seven complete CST days and +168 hours.
"""
import datetime as dt
import json
import math
from pathlib import Path
import urllib.parse
from urllib.error import HTTPError
from open_meteo import ForecastCooldown, get_json
from refresh_water_coverage import atomic_json

DATA = Path(__file__).resolve().parents[1] / 'public/data'
ENDPOINT = 'https://api.open-meteo.com/v1/forecast'


def parse(rows, stations, fetched, url):
    if not isinstance(rows, list):
        rows = [rows]
    if len(rows) != len(stations):
        raise ValueError('Forecast location count mismatch')
    result = {}
    for row, station in zip(rows, stations):
        if row.get('hourly_units', {}).get('temperature_2m') != '°C' or row.get('utc_offset_seconds') != 0:
            raise ValueError('Forecast units or timezone mismatch')
        for key, source in [('latitude', 'lat'), ('longitude', 'lon')]:
            if not isinstance(row.get(key), (int, float)) or not math.isfinite(row[key]) or abs(row[key] - station[source]) > 1:
                raise ValueError('Forecast location mismatch')
        times = row.get('hourly', {}).get('time', [])
        values = row.get('hourly', {}).get('temperature_2m', [])
        if not 1 <= len(times) <= 300 or len(times) != len(values):
            raise ValueError('Invalid hourly arrays')
        parsed = [dt.datetime.fromisoformat(t.replace('Z', '+00:00')) for t in times]
        if any(t.minute or t.second or t.microsecond or (t.tzinfo and t.utcoffset() != dt.timedelta(0)) for t in parsed):
            raise ValueError('Invalid forecast hour')
        parsed = [t.replace(tzinfo=dt.timezone.utc) for t in parsed]
        if any(b-a != dt.timedelta(hours=1) for a, b in zip(parsed, parsed[1:])):
            raise ValueError('Forecast hours are not continuous')
        if any(v is not None and (isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v)) for v in values):
            raise ValueError('Invalid forecast value')
        result[station['id']] = {'stationId': station['id'], 'fetchedAt': fetched, 'sourceUrl': url,
            'requestedLatitude': station['lat'], 'requestedLongitude': station['lon'],
            'gridLatitude': row['latitude'], 'gridLongitude': row['longitude'],
            'hourly': {'time': [t.isoformat(timespec='milliseconds').replace('+00:00', 'Z') for t in parsed], 'temperatureC': values}}
    return result


def main():
    stations = json.loads((DATA/'temperature-observations.json').read_text())['stations']
    output = DATA/'temperature-forecast.json'
    previous = json.loads(output.read_text()).get('stations', {}) if output.exists() else {}
    snapshot = {'fetchedAt': dt.datetime.now(dt.timezone.utc).isoformat(), 'stations': {s['id']: previous[s['id']] for s in stations if s['id'] in previous}, 'errors': []}
    for i in range(0, len(stations), 10):
        batch = stations[i:i+10]
        url = ENDPOINT+'?'+urllib.parse.urlencode({'latitude': ','.join(str(s['lat']) for s in batch), 'longitude': ','.join(str(s['lon']) for s in batch), 'hourly': 'temperature_2m', 'forecast_days': 8, 'past_days': 1, 'timezone': 'GMT', 'temperature_unit': 'celsius'})
        try:
            snapshot['stations'].update(parse(get_json(url), batch, dt.datetime.now(dt.timezone.utc).isoformat(), url))
        except Exception as error:
            snapshot['errors'].append({'stations': [s['id'] for s in batch], 'error': str(error)})
            if isinstance(error, ForecastCooldown) or isinstance(error, HTTPError) and error.code == 429:
                break
    atomic_json(output, snapshot)
    print(f"Temperature outlooks: {len(snapshot['stations'])}/{len(stations)} stations; {len(snapshot['errors'])} failed batches")
    if snapshot['errors']:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
