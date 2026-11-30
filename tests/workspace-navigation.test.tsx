// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import App from '../src/App';

vi.mock('../src/components/TrackMap', () => ({default: () => <div aria-label="Interactive railway map"/>}));

const collection = {type:'FeatureCollection', features:[]};
const subdivision = {id:'Example', name:'Example', role:'core', extent:'Example corridor', chainIds:['main']};
const sample = {id:'point-a', subdivision:'Example', chainId:'main', lat:50, lon:-102, mp:5, positionKm:3};
const gauge = {station:'TEST001', name:'Example Creek', lat:50, lon:-102, time:null, levelM:null,
  dischargeM3s:null, previousTime:null, previousLevelM:null, sourceUrl:'https://example.org/gauge'};

function openWorkspace(hash='') {
  history.replaceState(null, '', '/'+hash);
  const locations = {subdivisions:[subdivision], samples:[sample]};
  const files:Record<string,unknown> = {
    'daily-locations.json':locations,
    'network.json':{...locations, metadata:{}, tracks:collection, assets:collection},
    'gauges.json':{gauges:[gauge]}, 'temperature-observations.json':{stations:[]},
    'weather.json':{points:{}}, 'official-forecasts.json':{forecasts:[]},
    'map-layers.json':{products:{}}, 'basin-snow.json':{basins:[]},
  };
  const requests:string[] = [];
  vi.stubGlobal('fetch', async(input:RequestInfo|URL) => {
    const file = String(input).split('/').at(-1)!;
    requests.push(file);
    if (file in files) return Response.json(files[file]);
    if (file.endsWith('.geojson')) return Response.json(collection);
    return new Response(null, {status:503});
  });
  render(<App/>);
  return requests;
}
afterEach(() => {cleanup(); vi.unstubAllGlobals(); localStorage.clear(); history.replaceState(null,'','/');});

it('opens directly on the railway map and returns from a historical case through browser history',async()=>{
  const requests=openWorkspace();
  await screen.findByLabelText('Interactive railway map');
  expect(await screen.findByRole('link',{name:'Washout studies'})).toBeTruthy();
  expect(requests).toContain('network.json');
  expect(requests).not.toContain('crossing-comparison.json');
  expect(requests).not.toContain('daily-locations.json');
  fireEvent.click(screen.getByRole('link',{name:'Washout studies'}));
  await screen.findByRole('heading',{name:'Washout studies'});
  fireEvent.click(await screen.findByRole('link',{name:'Open Armley replay'}));
  await screen.findByRole('heading',{name:'Armley bridge replay'});
  expect(location.hash).toBe('#armley-section');
  expect(screen.getByRole('link',{name:'Washout studies'}).getAttribute('href')).toBe('#washout-studies');
  history.back();
  await screen.findByRole('heading',{name:'Washout studies'});
  history.back();
  await screen.findByLabelText('Interactive railway map');
});

it('opens the weather summary from the dashboard and follows a specific gauge back onto the map',async()=>{
  openWorkspace('#dashboard');
  fireEvent.click(await screen.findByRole('link',{name:'Weather summary'}));
  await screen.findByRole('heading',{name:'Weather and water'});
  expect(location.hash).toBe('#daily-summary');
  const link=await screen.findByRole('link',{name:'Open gauge on map'});
  expect(link.getAttribute('href')).toBe('#map/gauge/TEST001');
  fireEvent.click(link);
  const panel=await screen.findByRole('complementary',{name:'Selected location dashboard'});
  await within(panel).findByRole('heading',{name:'Example Creek'});
  fireEvent.click(within(panel).getByRole('button',{name:'Close selection details'}));
  await waitFor(()=>expect(location.hash).toBe('#map'));
  expect(screen.getByLabelText('Interactive railway map')).toBeTruthy();
});

it('keeps the legacy field-report bookmark on the map after dismissal',async()=>{
  openWorkspace('#field-report');
  const dialog=await screen.findByRole('dialog',{name:'Field reports'});
  fireEvent.click(within(dialog).getByRole('button',{name:'Close tool'}));
  await waitFor(()=>expect(location.hash).toBe('#map'));
  expect(await screen.findByLabelText('Interactive railway map')).toBeTruthy();
});
