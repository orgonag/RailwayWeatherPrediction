// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, render, screen, waitFor, within} from '@testing-library/react';
import DailyDashboard from '../src/components/DailyDashboard';
import {corridorBounds} from '../src/map/warnings';
import {HOUR, hourDate} from '../src/map/weather';

afterEach(()=>{cleanup();vi.unstubAllGlobals();window.localStorage.clear();});

it('places actual readings, missing gauges and dated forecast coverage on the selected rail point',async()=>{
  const start=hourDate(new Date()).getTime();
  const at=(offset:number)=>new Date(start+offset*HOUR).toISOString();
  const sample={id:'rail-example',subdivision:'Example line',chainId:'example-chain',lat:52,lon:-104,mp:null,positionKm:0};
  const station={name:'Example thermometer',id:'example-stn',lat:52.01,lon:-104,observedAt:at(-1),temperatureC:0};
  const gauge={name:'Example Creek',station:'example-water',lat:52,lon:-104.01,time:at(-72),levelM:null,dischargeM3s:0,provider:'Example authority',sourceUrl:'https://example.org/gauge'};
  const files:Record<string,unknown>={
    'daily-locations.json':{subdivisions:[{name:sample.subdivision,extent:'Example valley'}],samples:[sample]},
    'temperature-observations.json':{stations:[station]},'gauges.json':{gauges:[gauge]},
    'weather.json':{points:{[sample.id]:{sampleId:sample.id,fetchedAt:at(-12),hourly:{}}}},
    'official-forecasts.json':{forecasts:[{lat:52,lon:-104,name:'Example Town',id:'area',sourceUrl:'https://weather.gc.ca/example',issuedAt:at(-1),periods:[{name:'Monday',summary:'Light showers near the river.'}]}]},
    'warnings.json':{fetchedAt:new Date().toISOString(),bounds:corridorBounds,alerts:[],sourceUrl:'https://example.org/warnings'}
  };
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>files[url.split('/').at(-1)!]
    ? Response.json(files[url.split('/').at(-1)!]) : new Response('',{status:503})));
  render(<DailyDashboard/>);
  const obs=within(await screen.findByRole('region',{name:'Observed weather'}));
  expect(obs.getByRole('heading',{name:station.name})).toBeTruthy();
  expect(obs.getByText('0.0')).toBeTruthy();
  expect(obs.getByRole('link',{name:'Open station on map'}).getAttribute('href')).toBe('#map/observation/'+station.id);
  const water=within(screen.getByRole('region',{name:'Water gauge'}));
  expect(water.getByText('0.00')).toBeTruthy();
  expect(water.getByText(/Older reading/)).toBeTruthy();
  expect(water.getByRole('link',{name:'Gauge source ↗'}).getAttribute('href')).toBe(gauge.sourceUrl);
  expect(screen.getByText(/saved hourly forecast is out of date/)).toBeTruthy();
  expect(screen.getByText(/Light showers near the river/)).toBeTruthy();
  expect(screen.getByText('No active alerts in the selected area.')).toBeTruthy();
});

it('shows a newly fetched forecast and alert status as soon as they arrive',async()=>{
  const start=hourDate(new Date()).getTime();
  const at=(h:number)=>new Date(start+h*HOUR).toISOString();
  const sample={id:'example-west',subdivision:'Example West',chainId:'example',lat:52,lon:-104,mp:4,positionKm:6};
  const files:Record<string,unknown>={
    'daily-locations.json':{subdivisions:[{name:sample.subdivision,extent:'Example West'}],samples:[sample]},
    'temperature-observations.json':{stations:[]},'gauges.json':{gauges:[]},'weather.json':{points:{}},
    'official-forecasts.json':{forecasts:[{lat:52,lon:-104,name:'Test area',id:'test',sourceUrl:'https://weather.gc.ca/example',issuedAt:at(-72),periods:[{name:'Saturday',summary:'Old area forecast.'}]}]},
    'warnings.json':{bounds:corridorBounds,alerts:[],sourceUrl:'https://example.org/warnings',fetchedAt:at(-72)}
  };
  let resolveForecast!:(r:Response)=>void,resolveWarnings!:(r:Response)=>void;
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    if(url.includes('/v1/forecast?')) return new Promise<Response>(resolve=>{resolveForecast=resolve;});
    if(url.includes('/weather-alerts/items?')) return new Promise<Response>(resolve=>{resolveWarnings=resolve;});
    const file=files[url.split('/').at(-1)!];
    return file ? Response.json(file) : new Response('',{status:503});
  }));
  render(<DailyDashboard/>);
  const dated=await screen.findByText(/Dated Environment Canada forecast/);
  expect(dated.closest('details')?.open).toBe(false);
  expect(screen.getByText(/Latest alert status unconfirmed/)).toBeTruthy();
  await waitFor(()=>{
    expect(resolveForecast).toBeTypeOf('function');
    expect(resolveWarnings).toBeTypeOf('function');
  });
  const series=Array(25).fill(2);
  resolveForecast(Response.json({hourly:{time:Array.from({length:25},(_,i)=>at(i)),
    rain:series,showers:series,snowfall:series,temperature_2m:series,precipitation:series,snow_depth:series,wind_speed_10m:series,wind_gusts_10m:series}}));
  resolveWarnings(Response.json({type:'FeatureCollection',features:[],links:[],numberMatched:0}));
  expect(await screen.findByText(/Open-Meteo rail forecast/)).toBeTruthy();
  expect(await screen.findByText('No active alerts in the selected area.')).toBeTruthy();
});
