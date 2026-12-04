// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import App from '../src/App';
import type {MapProps} from '../src/map/contracts';
import {corridorBounds} from '../src/map/warnings';

vi.mock('../src/components/TrackMap', () => ({default: ({subdivision}: MapProps) =>
  <div aria-label="Interactive railway map"><output aria-label="Railway map scope">{subdivision || 'Province'}</output></div>}));

const collection = {type:'FeatureCollection', features:[]};
const subdivision = {id:'Example', name:'Example', role:'core', extent:'Example corridor', chainIds:['main']};
const sample = {id:'point-a', subdivision:'Example', chainId:'main', lat:50, lon:-102, mp:5, positionKm:3};
const gauge = {station:'TEST001', name:'Example Creek', lat:50, lon:-102, time:null, levelM:null,
  dischargeM3s:null, previousTime:null, previousLevelM:null, sourceUrl:'https://example.org/gauge'};

function openWorkspace(hash='', feeds:Record<string,unknown>={}) {
  history.replaceState(null, '', '/'+hash);
  const locations = {subdivisions:[subdivision], samples:[sample]};
  const files:Record<string,unknown> = {
    'daily-locations.json':locations,
    'network.json':{...locations, metadata:{}, tracks:collection, assets:collection},
    'gauges.json':{gauges:[gauge]}, 'temperature-observations.json':{stations:[]},
    'weather.json':{points:{}}, 'official-forecasts.json':{forecasts:[]},
    'map-layers.json':{products:{}}, 'basin-snow.json':{basins:[]},
    ...feeds,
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

it.each(['', '#dashboard', '#map'])('opens the whole railway despite a saved subdivision on %j', async hash => {
  localStorage.setItem('rwp-map-subdivision-v1', subdivision.id);
  openWorkspace(hash);
  expect((await screen.findByLabelText('Railway map scope')).textContent).toBe('Province');
  const selector=screen.getByRole('combobox',{name:'Subdivision'}) as HTMLSelectElement;
  expect(selector.selectedOptions[0].text).toBe('Saskatchewan');
  expect(selector.value).toBe('');
});

it('can focus a subdivision and return to the Saskatchewan overview from More tools',async()=>{
  openWorkspace();
  await screen.findByLabelText('Interactive railway map');
  const selector=screen.getByRole('combobox',{name:'Subdivision'}) as HTMLSelectElement;
  fireEvent.change(selector,{target:{value:subdivision.id}});
  expect(screen.getByLabelText('Railway map scope').textContent).toBe(subdivision.id);
  fireEvent.click(screen.getByRole('button',{name:'More tools'}));
  fireEvent.click(screen.getByRole('button',{name:'Saskatchewan overview'}));
  expect(screen.getByLabelText('Railway map scope').textContent).toBe('Province');
  expect(selector.value).toBe('');
});

it('opens the requested subdivision when following its map link',async()=>{
  openWorkspace('#map/subdivision/Example');
  expect((await screen.findByLabelText('Railway map scope')).textContent).toBe(subdivision.id);
  expect((screen.getByRole('combobox',{name:'Subdivision'}) as HTMLSelectElement).value).toBe(subdivision.id);
  expect(screen.queryByRole('complementary',{name:'Selected location dashboard'})).toBeNull();
});

it('opens a live gauge first for a place search and keeps a matching replay among 30 results',async()=>{
  const gauges=Array.from({length:31},(_,index)=>({...gauge,station:'TEST-'+index,name:'Example Creek '+index}));
  openWorkspace('#map',{'gauges.json':{gauges}});
  await screen.findByLabelText('Interactive railway map');
  const search=screen.getByRole('searchbox',{name:'Find a location'});
  fireEvent.change(search,{target:{value:'Creek'}});
  await screen.findByRole('button',{name:/Stream gauge · TEST-0/});
  expect(screen.getAllByRole('button',{name:/Stream gauge/})).toHaveLength(29);
  expect(screen.getByRole('button',{name:/Birch Creek track section/})).toBeTruthy();
  fireEvent.keyDown(search,{key:'Enter'});
  const panel=await screen.findByRole('complementary',{name:'Selected location dashboard'});
  expect(within(panel).getByRole('heading',{name:'Example Creek 0'})).toBeTruthy();
});

it.each([
  ['Birch Creek replay','#birch-section'],
  ['Armley bridge replay','#armley-section'],
  ['section inspection watches','#compare-crossings'],
])('opens the named historical case for %s',async(query,hash)=>{
  openWorkspace('#map',{'gauges.json':{gauges:[{...gauge,name:'Example '+query+' location'}]}});
  await screen.findByLabelText('Interactive railway map');
  const search=screen.getByRole('searchbox',{name:'Find a location'});
  fireEvent.change(search,{target:{value:query}});
  await screen.findByRole('button',{name:/Stream gauge/});
  fireEvent.keyDown(search,{key:'Enter'});
  await waitFor(()=>expect(location.hash).toBe(hash));
});

it('offers a subdivision choice before showing an along-the-line forecast from the overview',async()=>{
  openWorkspace();
  await screen.findByLabelText('Interactive railway map');
  fireEvent.click(screen.getByRole('button',{name:'More tools'}));
  fireEvent.click(screen.getByRole('button',{name:'Along the line'}));
  const dialog=screen.getByRole('dialog',{name:'Along the line'});
  const selector=within(dialog).getByRole('combobox',{name:'Forecast subdivision'}) as HTMLSelectElement;
  expect(selector.value).toBe('');
  expect(within(dialog).queryByRole('table')).toBeNull();
  fireEvent.change(selector,{target:{value:subdivision.id}});
  expect(within(dialog).getByRole('heading',{name:'Example forecast'})).toBeTruthy();
  expect(within(dialog).getByRole('table')).toBeTruthy();
});

it('opens directly on the railway map and returns from a historical case through browser history',async()=>{
  const requests=openWorkspace();
  await screen.findByLabelText('Interactive railway map');
  expect(requests).toContain('network.json');
  expect(requests).not.toContain('crossing-comparison.json');
  expect(requests).not.toContain('daily-locations.json');
  fireEvent.click(screen.getByRole('button',{name:'More tools'}));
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
  fireEvent.click(await screen.findByRole('button',{name:'More tools'}));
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

it('keeps secondary controls out of the opening map and makes the weather overlays reachable',async()=>{
  openWorkspace('#map');
  await screen.findByLabelText('Interactive railway map');
  expect(screen.getAllByRole('banner')).toHaveLength(1);
  expect(screen.getByRole('searchbox',{name:'Find a location'})).toBeTruthy();
  expect(screen.getByRole('button',{name:'Alerts'})).toBeTruthy();
  expect(screen.queryByRole('combobox',{name:'Weather layer'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Refresh weather'})).toBeNull();
  expect(screen.queryByRole('link',{name:'Weather summary'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Map layers'}));
  const layers=screen.getByRole('complementary',{name:'Map layers'});
  const weather=within(layers).getByRole('combobox',{name:'Weather layer'}) as HTMLSelectElement;
  expect(weather.value).toBe('temperature');
  fireEvent.change(weather,{target:{value:'wind'}});
  expect(weather.value).toBe('wind');
  expect(within(layers).getByRole('slider',{name:'Weather overlay opacity'})).toBeTruthy();
  fireEvent.click(within(layers).getByRole('button',{name:'Close panel'}));
  expect(screen.queryByRole('combobox',{name:'Weather layer'})).toBeNull();
  expect(screen.getByRole('slider',{name:'Forecast hour offset'})).toBeTruthy();
});

it('opens a source bulletin from Alerts and keeps custom thresholds available separately',async()=>{
  const now=Date.now();
  const start=new Date(now-3_600_000).toISOString();
  const alert={id:'example-bulletin',type:'Feature',properties:{
    alert_name_en:'Example rainfall warning',alert_code:'EX',alert_type:'warning',feature_id:'example-zone',
    feature_name_en:'Example valley',status_en:'new',publication_datetime:start,validity_datetime:start,
    expiration_datetime:new Date(now+3_600_000).toISOString(),
  },geometry:{type:'Polygon',coordinates:[[[-104,51],[-103,51],[-103,52],[-104,52],[-104,51]]]}};
  openWorkspace('#map',{'warnings.json':{fetchedAt:new Date(now).toISOString(),alerts:[alert],bounds:corridorBounds,
    sourceUrl:'https://example.org/warnings'}});
  fireEvent.click(await screen.findByRole('button',{name:/^Alerts\b/}));
  const bulletin=await screen.findByRole('link',{name:/Example rainfall warning/i});
  expect(bulletin.getAttribute('href')).toContain('/items/example-bulletin?f=html');
  const thresholds=screen.getByText('Custom threshold alerts');
  expect(bulletin.compareDocumentPosition(thresholds) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(thresholds);
  fireEvent.click(screen.getByRole('button',{name:'Set alert thresholds'}));
  expect(screen.getByRole('button',{name:'Save thresholds'})).toBeTruthy();
});

it('keeps the legacy field-report bookmark on the map after dismissal',async()=>{
  openWorkspace('#field-report');
  const dialog=await screen.findByRole('dialog',{name:'Field reports'});
  fireEvent.click(within(dialog).getByRole('button',{name:'Close tool'}));
  await waitFor(()=>expect(location.hash).toBe('#map'));
  expect(await screen.findByLabelText('Interactive railway map')).toBeTruthy();
});
