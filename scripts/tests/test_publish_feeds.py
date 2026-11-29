import datetime as dt
from io import BytesIO
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).parents[1]))
import publish_feeds as pipeline
import open_meteo as weather
from refresh_hydrology import refresh_station
import refresh_water_coverage as water

EARLY = '2025-01-01T00:00:00Z'
LATE = '2025-01-02T00:00:00Z'


def put(path, value):
    path.write_text(json.dumps(value))


class PipelineTests(unittest.TestCase):
    def test_weather_outage_keeps_source_time_while_gauge_refresh_advances(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            put(data/'weather.json', {'points': {'S': {'fetchedAt': EARLY}}})
            put(data/'gauges.json', {'gauges': [{'station': 'G', 'time': EARLY}]})
            def failure(command, **kwargs):
                (data/'weather.json').write_text('<html>upstream unavailable</html>')
                return subprocess.CompletedProcess(command, 1)
            def success(command, **kwargs):
                put(data/'gauges.json', {'gauges': [{'station': 'G', 'time': LATE}], 'checkedStations': 1})
                return subprocess.CompletedProcess(command, 0)
            old = {'lastSuccessAt': EARLY}
            a = pipeline.refresh_one('weather', pipeline.FEEDS['weather'], data, old, execute=failure)
            b = pipeline.refresh_one('gauges', pipeline.FEEDS['gauges'], data, old, execute=success)
            self.assertEqual((a['state'], a['dataAt'], a['lastSuccessAt']), ('retained', EARLY, EARLY))
            self.assertEqual((b['state'], b['dataAt']), ('updated', LATE))
            self.assertEqual(json.loads((data/'weather.json').read_text())['points']['S']['fetchedAt'], EARLY)

    def test_failed_final_contract_rolls_back_optional_files_anomaly(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            put(d/'gauges.json', {'gauges': [{'time': EARLY}]})
            def malformed(command, **kwargs):
                (d/'history').mkdir()
                put(d/'history'/'EXAMPLE.json', {})
                put(d/'gauges.json', {'gauges': [{'time': LATE}]})
                return subprocess.CompletedProcess(command, 0)
            def reject():
                raise ValueError('station coverage mismatch')
            result = pipeline.refresh_one('gauges', pipeline.FEEDS['gauges'], d, {}, execute=malformed, validate=reject)
            self.assertEqual(result['state'], 'retained')
            self.assertFalse((d/'history').exists())
            self.assertEqual(result['dataAt'], EARLY)

    def test_social_all_down_keeps_explicit_failure_and_prior_success_time(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            payload = {'schemaVersion': 1, 'sources': [{'status': 'ok'}], 'reports': [], 'lastSuccessAt': EARLY}
            put(data/'local-reports.json', payload)
            def unavailable(command, **kwargs):
                put(data/'local-reports.json', {**payload, 'sources':[{'status':'unavailable'}], 'checkedAt':LATE})
                return subprocess.CompletedProcess(command, 1)
            result = pipeline.refresh_one('social', pipeline.FEEDS['social'], data, {'lastSuccessAt': EARLY}, execute=unavailable)
            self.assertEqual((result['state'], result['lastSuccessAt']), ('unavailable', EARLY))
            self.assertEqual(json.loads((data/'local-reports.json').read_text())['checkedAt'], LATE)

    def test_restores_only_verified_allowed_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            body = b'{"points":{}}'
            manifest = {'schemaVersion': 1, 'runId': 'previous', 'files': {'weather.json': pipeline.digest(body)}}
            with patch.object(pipeline, 'download', side_effect=[json.dumps(manifest).encode(), body]):
                pipeline.restore('https://example.invalid', data, 'now')
            self.assertEqual((data/'weather.json').read_bytes(), body)
            with patch.object(pipeline, 'download', return_value=json.dumps({**manifest, 'files':{'../x': pipeline.digest(body)}}).encode()):
                with self.assertRaises(ValueError):
                    pipeline.restore('https://example.invalid', data, 'next')

    def test_rate_limit_does_not_retry_before_provider_delay(self):
        error = HTTPError('https://example.invalid', 429, 'limited', {'Retry-After':'3600'}, BytesIO())
        with tempfile.TemporaryDirectory() as tmp, patch.object(weather, 'COOLDOWN', Path(tmp)/'retry'), patch.object(weather, 'urlopen', side_effect=error) as opener, patch.object(weather.time, 'sleep') as sleep:
            with self.assertRaises(HTTPError):
                weather.get_json('https://example.invalid')
            self.assertEqual(opener.call_count, 1)
            sleep.assert_not_called()
            with self.assertRaises(weather.ForecastCooldown):
                weather.get_json('https://example.invalid/second-feed')
            self.assertEqual(opener.call_count, 1)
        error.close()
        self.assertEqual(weather.retry_delay('Wed, 01 Jan 2025 00:01:00 GMT', 1, dt.datetime(2025,1,1,tzinfo=dt.timezone.utc)), 60)

    def test_gauge_fallback_and_consecutive_failures_keep_provider_date_and_qualifiers(self):
        station = {'station':'EXAMPLE', 'name':'Example Creek', 'provider':'WSA', 'realtimeProvider':'WSA',
                   'sourceUrl':'https://example.invalid/wsa', 'provincialSourceUrl':'https://example.invalid/wsa'}
        observation = {'time':EARLY, 'levelM':1, 'dischargeM3s':None, 'levelQualifier':'Sample quality'}
        daily = {'date':'2024-12-25', 'levelM':0, 'dischargeM3s':None, 'levelQualifier':'Sample archive'}
        federal_url = 'https://example.invalid/federal'
        def station_response(*args, **kwargs):
            return {'observations':[dict(observation)], 'daily':[dict(daily)], 'sourceUrl':federal_url, 'errors':[],
                    'sourceMetadata':{'realtime':{'numberReturned':1}, 'daily':{'url':federal_url+'/daily'}}}
        def outage(*args, **kwargs):
            return {'observations':[], 'daily':[], 'sourceUrl':federal_url, 'errors':[],
                    'sourceMetadata':{'realtime':{'error':'unavailable'}, 'daily':{'error':'unavailable'}}}
        with tempfile.TemporaryDirectory() as tmp, patch.object(water,'DATA',Path(tmp)), patch.object(water,'fetch',side_effect=OSError('unavailable')):
            now = dt.datetime.fromisoformat(EARLY.replace('Z','+00:00'))
            with patch.object(water, 'refresh_station', side_effect=station_response):
                gauge, hist = water.acquire_station(station, now)
            self.assertEqual(gauge['realtimeProvider'],'ECCC')
            self.assertEqual(gauge['sourceUrl'],federal_url)
            self.assertEqual(gauge['provider'],'WSA')
            with patch.object(water,'refresh_station',side_effect=outage):
                for days in (1, 2):
                    gauge, hist = water.acquire_station(gauge, now + dt.timedelta(days=days))
                    meta = hist['sourceMetadata']
                    self.assertEqual((gauge['realtimeProvider'], meta['retainedObservationsSource']['provider']), ('ECCC','ECCC'))
                    self.assertEqual(meta['latestObservation'], EARLY)
                    self.assertEqual(meta['retainedObservationsFetchedAt'], EARLY)
                    self.assertEqual(meta['retainedDailyFetchedAt'], EARLY)
                    self.assertEqual(meta['retainedDailySource']['url'],federal_url+'/daily')
                    self.assertEqual(meta['qualityCounts']['levelQualifier'], {'Sample quality':1,'Sample archive':1})
                    self.assertEqual(hist['sourceUrl'],federal_url)

    def test_current_federal_forecast_status_uses_an_issued_edition(self):
        feed = {'fetchedAt':LATE, 'forecasts':[{'issuedAt':EARLY},{'issuedAt':'2025-01-02T01:00:00Z'}]}
        self.assertEqual(pipeline.content_status('federalForecasts', feed)[1], EARLY)

    def test_fast_gauge_refresh_reuses_archived_data_and_original_provenance(self):
        station = dict(station='EXAMPLE', name='Example Creek', lat=51, lon=-100,
                       historicalDatum=None, levelContinuityBreaks=[], remarks=[])
        prior = {'daily':[{'date':'2024-01-01','levelM':0,'dischargeM3s':None}],
                 'datum': 'Example datum', 'fetchedAt': EARLY,
                 'sourceMetadata':{'daily': {'url':'https://example.invalid/daily'}}}
        with patch('refresh_hydrology.fetch_records',return_value=([],{'numberReturned':0})) as get, patch('refresh_hydrology.fetch_json') as metadata:
            out = refresh_station(station, dt.datetime(2025,1,2,tzinfo=dt.timezone.utc), archived=prior)
            self.assertEqual(get.call_count,1)
            metadata.assert_not_called()
            self.assertEqual(out['daily'],prior['daily'])
            self.assertEqual(out['sourceMetadata']['daily'],prior['sourceMetadata']['daily'])
            self.assertEqual(out['sourceMetadata']['retainedDailyFetchedAt'],EARLY)


if __name__ == '__main__':
    unittest.main()
