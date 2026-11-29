import copy
from pathlib import Path
import sys
import unittest
sys.path.insert(0, str(Path(__file__).parents[1]))
from refresh_temperature_forecast import parse

class TemperatureForecastTests(unittest.TestCase):
    def setUp(self):
        self.station = {'id': 'one', 'lat': 51, 'lon': -104}
        self.row = {'latitude': 51, 'longitude': -104, 'utc_offset_seconds': 0,
                    'hourly_units': {'temperature_2m': '°C'}, 'hourly': {
                        'time': ['2026-10-28T00:00', '2026-10-28T01:00'], 'temperature_2m': [0, None]}}
    def test_nulls_provenance_and_canonical_hours(self):
        result = parse(self.row, [self.station], '2026-10-28T00:00:00Z', 'https://example.com')['one']
        self.assertEqual(result['hourly']['temperatureC'], [0, None])
        self.assertEqual(result['hourly']['time'][1], '2026-10-28T01:00:00.000Z')
        self.assertEqual(result['requestedLatitude'], 51)
        self.assertEqual(result['sourceUrl'], 'https://example.com')
    def test_rejects_wrong_unit_location_and_gap(self):
        for change in [{'utc_offset_seconds': -21600}, {'latitude': 58}, {'hourly_units': {'temperature_2m': '°F'}}]:
            with self.assertRaises(ValueError):
                parse({**self.row, **change}, [self.station], 'time', 'url')
        row=copy.deepcopy(self.row); row['hourly']['time'][1]='2026-10-28T02:00'
        with self.assertRaises(ValueError):
            parse(row, [self.station], 'time', 'url')
