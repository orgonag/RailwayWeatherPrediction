// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import L from 'leaflet';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import TrackMap from '../src/components/TrackMap';
import type { MapProps, WeatherLayerProduct } from '../src/map/contracts';
import type { Network } from '../src/types';

const network:Network={
  metadata:{version:'test',retrievedAt:'2026-10-28',sourceVintage:'historical',attribution:'OGL',snapshotSha256:'test'},
  subdivisions:[{id:'Wynyard',name:'Wynyard',role:'core',color:'#155e63',extent:'Bredenbury–Wynyard',notes:'',chainIds:['one','two']}],
  tracks:{type:'FeatureCollection',features:[
    {type:'Feature',properties:{id:'one',subdivision:'Wynyard',color:'#155e63',role:'core'},geometry:{type:'LineString',coordinates:[[-104,51],[-103.9,51.1]]}},
    {type:'Feature',properties:{id:'two',subdivision:'Wynyard',color:'#155e63',role:'core'},geometry:{type:'LineString',coordinates:[[-103.8,51.2],[-103.7,51.3]]}},
  ]},
  assets:{type:'FeatureCollection',features:[]},
  samples:[{id:'s1',subdivision:'Wynyard',chainId:'one',lat:51,lon:-104,mp:10,positionKm:0},{id:'s2',subdivision:'Wynyard',chainId:'two',lat:51.2,lon:-103.8,mp:null,positionKm:0}],
};
const product:WeatherLayerProduct={id:'rain',label:'Forecast precipitation',unit:'mm/h',wmsLayer:'GDPS.ETA_PR',style:'precipitation',sourceUrl:'https://geo.weather.gc.ca/geomet',times:['2026-10-28T06:00:00Z','2026-10-28T07:00:00Z'],runTime:'2026-10-28T00:00:00Z',legendUrl:null,status:'available'};
const props:MapProps={network,weather:null,subdivision:'Wynyard',selected:'s1',metric:'rain',offset:0,now:new Date('2026-10-28T06:00:00Z'),basins:null,showBasins:false,showAssets:false,onSelect:()=>{},onSubdivision:()=>{},fitRequest:0};
let map:L.Map;

beforeEach(()=>{
  // jsdom has SVG elements but does not expose the createSVGRect feature probe.
  (L.Browser as {svg:boolean}).svg=true;
  vi.stubGlobal('ResizeObserver',class {observe(){} disconnect(){} unobserve(){}});
  vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(600);
  const create=L.map;
  vi.spyOn(L,'map').mockImplementation((...args)=>{map=create(...args);return map;});
});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});

it('requests the exact WMS validity and removes weather when unavailable without changing the view',()=>{
  const {rerender}=render(<TrackMap {...props} weatherLayer={product} layerTime="2026-10-28T06:00:00Z"/>);
  const tiles=()=>[...document.querySelectorAll<HTMLImageElement>('.leaflet-weather-pane img')];
  expect(tiles().length).toBeGreaterThan(0);
  let query=new URL(tiles()[0].src).searchParams;
  expect(query.get('time')).toBe('2026-10-28T06:00:00Z');
  expect(query.get('styles')).toBe('precipitation');
  expect(query.get('DIM_REFERENCE_TIME')).toBe('2026-10-28T00:00:00Z');
  act(()=>{map.setView([51.1,-103.9],9,{animate:false});});
  const center=map.getCenter(),zoom=map.getZoom();
  rerender(<TrackMap {...props} weatherLayer={product} layerTime="2026-10-28T07:00:00Z"/>);
  query=new URL(tiles()[0].src).searchParams;
  expect(query.get('time')).toBe('2026-10-28T07:00:00Z');
  expect(map.getCenter()).toEqual(center);
  expect(map.getZoom()).toBe(zoom);
  rerender(<TrackMap {...props} weatherLayer={{...product,status:'unavailable'}} layerTime={null}/>);
  expect(tiles()).toHaveLength(0);
  expect(screen.getByRole('status').textContent).toMatch(/unavailable/i);
  expect(map.getCenter()).toEqual(center);
});

it('reports failed weather tiles as missing data',()=>{
  render(<TrackMap {...props} weatherLayer={product} layerTime="2026-10-28T06:00:00Z"/>);
  const tile=document.querySelector('.leaflet-weather-pane img');
  expect(tile).not.toBeNull();
  fireEvent.error(tile!);
  expect(screen.getByRole('status').textContent).toMatch(/missing|unavailable/i);
});

it('serializes canonical UTC instants at provider-supported seconds precision without changing metadata',()=>{
  const canonical:WeatherLayerProduct={...product,times:['2026-10-31T06:00:00.000Z'],runTime:'2026-10-28T06:00:00.000Z'};
  render(<TrackMap {...props} weatherLayer={canonical} layerTime="2026-10-31T06:00:00.000Z"/>);
  const tile=document.querySelector<HTMLImageElement>('.leaflet-weather-pane img');
  expect(tile).not.toBeNull();
  const query=new URL(tile!.src).searchParams;
  expect(query.get('time')).toBe('2026-10-31T06:00:00Z');
  expect(query.get('DIM_REFERENCE_TIME')).toBe('2026-10-28T06:00:00Z');
  expect(canonical.times).toEqual(['2026-10-31T06:00:00.000Z']);
  expect(canonical.runTime).toBe('2026-10-28T06:00:00.000Z');
});

it('can zoom after replacing or removing weather without detached grid event handlers',()=>{
  const {rerender}=render(<TrackMap {...props} weatherLayer={product} layerTime="2026-10-28T06:00:00Z"/>);
  rerender(<TrackMap {...props} weatherLayer={product} layerTime="2026-10-28T07:00:00Z"/>);
  expect(()=>act(()=>{map.setView([51.15,-103.85],8,{animate:false});})).not.toThrow();
  rerender(<TrackMap {...props} weatherLayer={null} layerTime={null}/>);
  expect(()=>act(()=>{map.setView([51.1,-103.9],9,{animate:false});})).not.toThrow();
  expect(screen.getByRole('region',{name:'Interactive railway track and forecast map'})).toBeTruthy();
});

it('fits the named subdivision and returns to the entire province with an empty filter',()=>{
  const all:Network={...network,tracks:{type:'FeatureCollection',features:[...network.tracks.features,
    {type:'Feature',properties:{id:'far',subdivision:'Hardisty',color:'#155e63',role:'core'},geometry:{type:'LineString',coordinates:[[-113,54],[-112.8,54.1]]}},
  ]}};
  const {rerender}=render(<TrackMap {...props} network={all}/>);
  expect(map.getBounds().contains([54,-113])).toBe(false);
  rerender(<TrackMap {...props} network={all} subdivision="" fitRequest={1}/>);
  expect(map.getBounds().contains([[49,-110],[60,-101.36]])).toBe(true);
});

it('never renders generated forecast dots, even for a selected sample or at close zoom',()=>{
  render(<TrackMap {...props} selection={null}/>);
  expect(document.querySelectorAll('.rwp-sample-marker.is-selected')).toHaveLength(0);
  act(()=>{map.setZoom(6,{animate:false});});
  expect(document.querySelectorAll('.rwp-value-tooltip')).toHaveLength(0);
  expect(document.querySelectorAll('.rwp-sample-marker')).toHaveLength(0);
  act(()=>{map.setZoom(12,{animate:false});});
  expect(document.querySelectorAll('.rwp-sample-marker,.rwp-value-tooltip')).toHaveLength(0);
});

it('keeps disconnected rail chains independent and provides safe keyboard thermometer and gauge selection',()=>{
  const onSelect=vi.fn(),onGauge=vi.fn(),onObservation=vi.fn();
  render(<TrackMap {...props} onSelect={onSelect} showObservations onObservation={onObservation} observations={[{id:'station',name:'Watrous',lat:51,lon:-104,temperatureC:2.5,observedAt:'2026-10-28T06:00:00Z',provider:'ECCC',source:'SWOB',sourceUrl:'https://weather.gc.ca',quality:'Observed'}]} showGauges onGauge={onGauge} gauges={[{station:'05MA011',name:'<img src=x onerror=alert(1)>',lat:51.05,lon:-103.95,time:null,levelM:null,dischargeM3s:null,previousTime:null,previousLevelM:null,sourceUrl:'https://wateroffice.ec.gc.ca'}]}/>);
  const railLines:L.Polyline[]=[];
  map.eachLayer(layer=>{if(layer instanceof L.Polyline&&layer.options.pane==='rail')railLines.push(layer);});
  expect(railLines).toHaveLength(2);
  expect(railLines.map(line=>(line.getLatLngs() as L.LatLng[]).length)).toEqual([2,2]);
  fireEvent.keyDown(screen.getByRole('button',{name:/Watrous.*observed 2.5.*Oct 28, 12:00 a.m. CST/i}),{key:'Enter',keyCode:13,charCode:13});
  expect(onObservation).not.toHaveBeenCalled();
  const popup=screen.getByRole('region',{name:'Map item information'});
  expect(popup.textContent).toContain('Observed weather');
  expect(popup.textContent).toContain('2.5 °C');
  fireEvent.click(screen.getByRole('button',{name:'More details'}));
  expect(onObservation).toHaveBeenCalledWith('station');
  expect(onSelect).not.toHaveBeenCalled();
  const gauge=screen.getByRole('button',{name:/Gauge 05MA011/});
  fireEvent.keyDown(gauge,{key:'Enter',keyCode:13,charCode:13});
  expect(onGauge).not.toHaveBeenCalled();
  expect(screen.getByRole('region',{name:'Map item information'}).textContent).toContain('Level Unavailable');
  fireEvent.click(screen.getByRole('button',{name:'More details'}));
  expect(onGauge).toHaveBeenCalledWith('05MA011');
  expect(document.querySelector('img[onerror]')).toBeNull();
});

it('passes the clicked independent chain and map location to the track selection handler',()=>{
  const onTrackClick=vi.fn(),onSubdivision=vi.fn();
  render(<TrackMap {...props} onTrackClick={onTrackClick} onSubdivision={onSubdivision}/>);
  let clicked:L.Polyline|undefined;
  map.eachLayer(layer=>{if(layer instanceof L.Polyline&&layer.options.pane==='rail'&&layer.feature?.properties.id==='two')clicked=layer;});
  expect(clicked).toBeDefined();
  act(()=>{clicked!.fire('click',{latlng:L.latLng(51.25,-103.75)});});
  expect(onTrackClick).not.toHaveBeenCalled();
  expect(screen.getByRole('region',{name:'Map item information'}).textContent).toContain('Rail forecast unavailable');
  fireEvent.click(screen.getByRole('button',{name:'More details'}));
  expect(onTrackClick).toHaveBeenCalledWith('two',51.25,-103.75);
  expect(onSubdivision).not.toHaveBeenCalled();
});

it('allows snow water fill independently from basin outlines and selects by public station identity',()=>{
  const onBasin=vi.fn();
  const basins:MapProps['basins']={type:'FeatureCollection',features:[{type:'Feature',properties:{StationNum:'05MA011',NameNom:'Birch Creek',Area_km2:1137.33},geometry:{type:'Polygon',coordinates:[[[-104.2,50.9],[-103.6,50.9],[-103.6,51.4],[-104.2,50.9]]]}}]};
  const snowpack:MapProps['snowpack']={fetchedAt:'2026-10-28T06:00:00Z',errors:[],basins:[{station:'05MA011',name:'Birch Creek',time:'2026-10-28T06:00:00Z',sweMm:32,snowDepthCm:null,seasonalMeanMm:null,coverageFraction:1,sampleCount:4,method:'Model grid samples',sourceUrl:'https://example.org'}]};
  const {rerender}=render(<TrackMap {...props} basins={basins} snowpack={snowpack} showSnowpack showBasins={false} onBasin={onBasin}/>);
  expect(document.querySelectorAll('.leaflet-basin-snow-pane path')).toHaveLength(1);
  expect(document.querySelectorAll('.leaflet-basin-outline-pane path')).toHaveLength(0);
  fireEvent.click(document.querySelector('.leaflet-basin-snow-pane path')!);
  expect(screen.getByRole('region',{name:'Map item information'}).textContent).toContain('32.0 mm');
  fireEvent.click(screen.getByRole('button',{name:'More details'}));
  expect(onBasin).toHaveBeenCalledWith('05MA011');
  rerender(<TrackMap {...props} basins={basins} snowpack={snowpack} showSnowpack={false} showBasins onBasin={onBasin}/>);
  expect(document.querySelectorAll('.leaflet-basin-snow-pane path')).toHaveLength(0);
  expect(document.querySelectorAll('.leaflet-basin-outline-pane path')).toHaveLength(1);
});

it('holds the completed image while a slow next frame loads, then swaps only on load',()=>{
  const onWeatherFrame=vi.fn();
  const {rerender}=render(<TrackMap {...props} onWeatherFrame={onWeatherFrame} weatherLayer={product} layerTime={product.times[0]}/>);
  const layers=()=>{const found:L.TileLayer.WMS[]=[];map.eachLayer(l=>{if(l instanceof L.TileLayer.WMS)found.push(l);});return found;};
  const first=layers()[0];act(()=>{first.fire('load');});
  expect(onWeatherFrame.mock.lastCall?.[0].status).toBe('ready');
  rerender(<TrackMap {...props} onWeatherFrame={onWeatherFrame} weatherLayer={product} layerTime={product.times[1]}/>);
  expect(layers()).toHaveLength(2);
  expect(onWeatherFrame.mock.lastCall?.[0]).toMatchObject({status:'loading',displayedTime:product.times[0]});
  expect(screen.getByRole('status').textContent).toContain('Showing previous image');
  act(()=>{layers().find(l=>l!==first)!.fire('load');});
  expect(layers()).toHaveLength(1);
  expect(onWeatherFrame.mock.lastCall?.[0]).toMatchObject({status:'ready',displayedTime:product.times[1]});
});

it('changes opacity without requesting another frame and bounds weather requests to the rail region',()=>{
 const {rerender}=render(<TrackMap {...props} weatherLayer={product} layerTime={product.times[0]}/>);
 let layer:L.TileLayer.WMS|undefined;map.eachLayer(l=>{if(l instanceof L.TileLayer.WMS)layer=l;});
 act(()=>{layer!.fire('load');});
 const tiles=[...document.querySelectorAll('.leaflet-weather-pane img')];
 rerender(<TrackMap {...props} weatherLayer={product} layerTime={product.times[0]} weatherOpacity={.3}/>);
 expect([...document.querySelectorAll('.leaflet-weather-pane img')]).toEqual(tiles);
 expect(layer!.options.opacity).toBe(.3);
 expect((layer!.options.bounds as L.LatLngBounds).contains([51,-104])).toBe(true);
 expect((layer!.options.bounds as L.LatLngBounds).contains([49,-123])).toBe(false);
 expect(layer!.options.maxNativeZoom).toBe(8);
});

it('times out slow imagery with an explicit paused/error state',()=>{
 vi.useFakeTimers();const onWeatherFrame=vi.fn();
 render(<TrackMap {...props} onWeatherFrame={onWeatherFrame} weatherLayer={product} layerTime={product.times[0]}/>);
 act(()=>{vi.advanceTimersByTime(25000);});
 expect(onWeatherFrame.mock.lastCall?.[0].status).toBe('error');
 expect(screen.getByRole('status').textContent).toContain('Playback paused');
 vi.useRealTimers();
});

it('exposes an independently selectable calculated mile reference and regional basin',()=>{
 const onAsset=vi.fn(),onBasin=vi.fn();
 const withAsset:Network={...network,assets:{type:'FeatureCollection',features:[{type:'Feature',properties:{id:'mile-10',kind:'milepost',name:'Mile 10 · calculated',subdivision:'Wynyard',mp:10},geometry:{type:'Point',coordinates:[-104,51]}}]}};
 render(<TrackMap {...props} network={withAsset} selection={{kind:'asset',id:'mile-10'}} assetVisibility={{gauges:false,basins:false,assets:false,snowpack:false,mileposts:true}} onAsset={onAsset} showMajorBasins onBasin={onBasin} majorBasins={{type:'FeatureCollection',features:[{type:'Feature',properties:{id:'regional-one',name:'Regional One'},geometry:{type:'Polygon',coordinates:[[[-104.2,50.9],[-103.6,50.9],[-103.6,51.4],[-104.2,50.9]]]}}]}}/>);
 fireEvent.click(screen.getByRole('button',{name:/Mile 10 · calculated/}));
 fireEvent.click(screen.getByRole('button',{name:'More details'}));expect(onAsset).toHaveBeenCalledWith('mile-10');
 fireEvent.click(screen.getByRole('button',{name:/Regional One · regional/}));
 fireEvent.click(screen.getByRole('button',{name:'More details'}));expect(onBasin).toHaveBeenCalledWith('regional-one');
});

// Terrain and arrows must remain independent of the forecast playback clock.
it('loads published elevation only when enabled and requests stream arrows only at detailed zoom',()=>{
 const {rerender}=render(<TrackMap {...props}/>);
 expect(document.querySelectorAll('.leaflet-terrain-pane img,.leaflet-drainage-pane img')).toHaveLength(0);
 rerender(<TrackMap {...props} showTerrain showFlow/>);
 const image=document.querySelector<HTMLImageElement>('.leaflet-terrain-pane img');
 expect(new URL(image!.src).searchParams.get('layers')).toBe('cdem.color-shaded-relief');
 expect(document.querySelectorAll('.leaflet-drainage-pane img')).toHaveLength(0);
 expect(screen.getByText(/Zoom in to see stream direction/)).toBeTruthy();
 act(()=>{map.setZoom(12,{animate:false});});
 const arrows=document.querySelector<HTMLImageElement>('.leaflet-drainage-pane img');
 expect(new URL(arrows!.src).searchParams.get('layers')).toContain('flowdirection_1');
 expect(new URL(arrows!.src).searchParams.has('time')).toBe(false);
 fireEvent.error(arrows!);expect(screen.getByText(/Stream-direction imagery unavailable/)).toBeTruthy();
 rerender(<TrackMap {...props}/>);
 expect(document.querySelectorAll('.leaflet-terrain-pane img,.leaflet-drainage-pane img')).toHaveLength(0);
 expect(()=>act(()=>{map.setZoom(10,{animate:false});})).not.toThrow();
});

it.each([375,1100])('frames all Saskatchewan on a %ipx screen and preserves a manual view across updates',width=>{
  vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(width);
  const overview={...props,subdivision:'',selection:null};
  const {rerender}=render(<TrackMap {...overview}/>);
  const extent=L.latLngBounds([49,-110],[60,-101.36]);
  expect(map.getBounds().contains(extent)).toBe(true);
  const outline=document.querySelector('.rwp-province-boundary');
  expect(outline?.getAttribute('fill')).toBe('none');
  expect(outline?.classList.contains('leaflet-interactive')).toBe(false);
  act(()=>{map.setView([51.38,-103.75],10,{animate:false});});
  expect(document.querySelector('.rwp-province-boundary')).toBeNull();
  rerender(<TrackMap {...overview} network={{...network}} showSnowpack/>);
  expect(map.getZoom()).toBe(10);
  expect(map.getCenter().distanceTo([51.38,-103.75])).toBeLessThan(1);
  rerender(<TrackMap {...overview} fitRequest={1}/>);
  expect(map.getBounds().contains(extent)).toBe(true);
  expect(document.querySelector('.rwp-province-boundary')).not.toBeNull();
});

it('groups only enabled reporting sources and drills down to the individual station, gauge and forecast',()=>{
  const observed={id:'station',name:'Example upland',lat:51,lon:-104,temperatureC:1,observedAt:null,source:'example',sourceUrl:'https://example.org/',quality:'observed',provider:'example'};
  const gauge={station:'gauge',name:'Example stream',lat:51,lon:-104.01,time:null,levelM:null,dischargeM3s:null,previousTime:null,previousLevelM:null,sourceUrl:'https://example.org/'};
  const forecast={id:'town',name:'Example town',lat:51,lon:-104.03,issuedAt:props.now.toISOString(),sourceUrl:'https://weather.gc.ca/en/location/example',periods:[{name:'Today',summary:'Clear'}]};
  const overview={...props,subdivision:'',selection:null,onOverviewChange:vi.fn(),showObservations:true,observations:[observed],showGauges:true,gauges:[gauge],officialWeather:{now:props.now,forecasts:[forecast]}};
  const {rerender}=render(<TrackMap {...overview}/>);
  expect(screen.getByRole('button',{name:/Zoom to 3 weather and water sources/}).textContent).toBe('3');
  expect(document.querySelector('.rwp-temperature-marker,.rwp-gauge-marker,.rwp-community-forecast-marker')).toBeNull();
  rerender(<TrackMap {...overview} showGauges={false}/>);
  expect(screen.getByRole('button',{name:/Zoom to 2 weather and water sources/}).textContent).toBe('2');
  rerender(<TrackMap {...overview}/>);
  fireEvent.keyDown(screen.getByRole('button',{name:/Zoom to 3/}),{key:' '});
  expect(document.querySelector('.rwp-report-group')).toBeNull();
  expect(document.querySelectorAll('.rwp-temperature-marker,.rwp-gauge-marker,.rwp-community-forecast-marker')).toHaveLength(3);
  expect(overview.onOverviewChange).toHaveBeenLastCalledWith(false);
});

it('zooms to a searched point from the province and keeps rail details at their actual tap position',()=>{
  const {rerender}=render(<TrackMap {...props} subdivision="" selection={null}/>);
  rerender(<TrackMap {...props} selection={{kind:'track',id:'s1'}}/>);
  expect(map.getZoom()).toBeGreaterThanOrEqual(10);
  expect(map.getCenter().distanceTo([51,-104])).toBeLessThan(1);
  rerender(<TrackMap {...props} subdivision="" selection={null} fitRequest={1}/>);
  rerender(<TrackMap {...props} selection={{kind:'place',id:'two',lat:51.27,lon:-103.73,subdivision:'Wynyard'}}/>);
  expect(map.getCenter().distanceTo([51.27,-103.73])).toBeLessThan(1);
});

it('keeps the open thermometer popup on its station when the displayed forecast hour changes',()=>{
  const station={id:'test-mast',name:'Example mast',lat:51,lon:-104,temperatureC:3,observedAt:'2024-10-13T01:00:00Z',
    provider:'Example service',source:'Example observation',sourceUrl:'https://example.org/weather',quality:'Reported'};
  const displayed=new Date('2024-10-13T01:00:00Z');
  const f={stationId:station.id,fetchedAt:displayed.toISOString(),sourceUrl:'https://example.org/forecast',requestedLatitude:51,requestedLongitude:-104,gridLatitude:51,gridLongitude:-104,
    hourly:{time:[displayed.toISOString(),'2024-10-13T02:00:00.000Z'],temperatureC:[6,0]}};
  const inspect=vi.fn(),extra={observations:[station],showObservations:true,onInspectMapItem:inspect};
  const {rerender}=render(<TrackMap {...props} {...extra}/>);
  const marker=screen.getByRole('button',{name:/Example mast/});
  fireEvent.keyDown(marker,{key:' '});
  const section=screen.getByRole('region',{name:'Map item information'});
  expect(section.textContent).toContain('3.0 °C');
  expect(document.activeElement).toBe(section);
  expect(inspect).toHaveBeenCalledTimes(1);
  rerender(<TrackMap {...props} {...extra} temperatureForecasts={{[station.id]:f}} temperatureAt={displayed}/>);
  expect(section.textContent).toContain('Station forecast · Open-Meteo');
  expect(section.textContent).toContain('6.0 °C');
  expect(section.textContent).not.toContain('3.0 °C');
  rerender(<TrackMap {...props} {...extra} temperatureForecasts={{[station.id]:f}} temperatureAt={new Date('2024-10-13T02:00:00Z')}/>);
  expect(section.textContent).toContain('0.0 °C');
  rerender(<TrackMap {...props} {...extra} showObservations={false}/>);
  expect(screen.queryByRole('region',{name:'Map item information'})).toBeNull();
});

it('opens the keyboard rail popup at the visible rail segment, including when both vertices are offscreen',()=>{
  vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(375);
  const longRail:Network={...network,tracks:{type:'FeatureCollection',features:[{
    type:'Feature',properties:{id:'west',subdivision:'Example',color:'#155e63',role:'core'},
    geometry:{type:'LineString',coordinates:[[-113,51],[-100,51]]},
  }]}};
  const details=vi.fn();
  render(<TrackMap {...props} network={longRail} subdivision="Example" selection={null} onTrackClick={details}/>);
  act(()=>{map.setView([51,-102],10,{animate:false});});
  const before=map.getBounds();
  expect(before.contains([51,-113])).toBe(false);
  expect(before.contains([51,-100])).toBe(false);
  fireEvent.keyDown(screen.getByRole('button',{name:'Example subdivision'}),{key:' '});
  let popup:L.Popup|undefined;
  map.eachLayer(layer=>{if(layer instanceof L.Popup)popup=layer;});
  const anchor=popup!.getLatLng()!;
  expect(before.contains(anchor)).toBe(true);
  expect(anchor.distanceTo([51,-102])).toBeLessThan(150);
  fireEvent.click(screen.getByRole('button',{name:'More details'}));
  expect(details).toHaveBeenCalledWith('west',anchor.lat,anchor.lng);
});
