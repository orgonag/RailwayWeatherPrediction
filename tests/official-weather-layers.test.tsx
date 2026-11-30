// @vitest-environment jsdom
import {useEffect, useRef} from 'react';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import L from 'leaflet';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {useOfficialWeatherLayers, type OfficialWeatherMapOptions} from '../src/map/official-weather-layers';
import {corridorBounds, type OfficialAlert, type WarningSnapshot} from '../src/map/warnings';
import type {CommunityForecast} from '../src/components/OfficialForecast';

const now=new Date('2011-03-06T16:00:00Z');
let testMap:L.Map;
function Harness(props:OfficialWeatherMapOptions) {
  const mount=useRef<HTMLDivElement>(null),map=useRef<L.Map|null>(null);
  useEffect(()=>{
    testMap=L.map(mount.current!,{attributionControl:false,zoomControl:false}).setView([51.5,-104.5],8);
    map.current=testMap;
    return ()=>{testMap.remove();map.current=null;};
  },[]);
  useOfficialWeatherLayers(map,props);
  return <div ref={mount}/>;
}

const forecast:CommunityForecast={id:'example',name:'Example Valley',lat:51.62,lon:-104.2,
  issuedAt:'2011-03-06T14:00:00Z',sourceUrl:'https://weather.gc.ca/en/location/index.html?coords=51.62,-104.2',
  periods:[{name:'Today',summary:'Cloud with light rain.'},{name:'Tonight',summary:'Clearing.'}]};
const outer=[[-105,51],[-104,51],[-104,52],[-105,52],[-105,51]];
const hole=[[-104.7,51.4],[-104.5,51.4],[-104.5,51.6],[-104.7,51.6],[-104.7,51.4]];
const warning:OfficialAlert={id:'rain-v1',type:'Feature',geometry:{type:'Polygon',coordinates:[outer,hole]},
  properties:{alert_code:'RAIN',alert_type:'warning',alert_name_en:'Example rain warning',feature_id:'one',feature_name_en:'Example Valley',
    status_en:'issued',publication_datetime:'2011-03-06T13:00:00Z',validity_datetime:'2011-03-06T14:00:00Z',expiration_datetime:'2011-03-06T19:00:00Z'}};
const snapshot=(alerts:OfficialAlert[]):WarningSnapshot=>({alerts,fetchedAt:'2011-03-06T15:56:00Z',sourceUrl:'https://example.org/warnings',bounds:corridorBounds});

beforeEach(()=>{
  (L.Browser as {svg:boolean}).svg=true;
  vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(600);
});
afterEach(()=>{cleanup();vi.restoreAllMocks();});

it('places a forecast at its named community, opens by keyboard and preserves a dated issue time',()=>{
  const inspect=vi.fn();
  const old={...forecast,issuedAt:'2011-03-05T09:00:00Z'};
  const forecasts=[old,{...forecast,id:'future',name:'Future',issuedAt:'2011-03-07T20:00:00Z'},
    {...forecast,id:'wrong-source',name:'Untrusted',sourceUrl:'https://example.org/'}];
  const {rerender}=render(<Harness forecasts={forecasts} now={now} onInspectMapItem={inspect}/>);
  const button=screen.getByRole('button',{name:'Community forecast · Example Valley'});
  expect(screen.queryByRole('button',{name:/Future|Untrusted/})).toBeNull();
  const markers:L.Marker[]=[];
  testMap.eachLayer(layer=>{if(layer instanceof L.Marker)markers.push(layer);});
  expect(markers.map(m=>m.getLatLng())).toEqual([L.latLng(forecast.lat,forecast.lon)]);
  fireEvent.keyDown(button,{key:' '});
  expect(document.activeElement).toBe(screen.getByRole('heading',{name:'Example Valley forecast'}));
  expect(inspect).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/Dated forecast/)).toBeTruthy();
  expect(screen.getByText(/Cloud with light rain/)).toBeTruthy();
  expect(screen.getByRole('link',{name:'Environment Canada forecast'}).getAttribute('href')).toBe(forecast.sourceUrl);
  rerender(<Harness forecasts={forecasts} now={new Date(now.getTime()+60000)}/>);
  expect(screen.getByRole('button',{name:'Community forecast · Example Valley'})).toBe(button);
  expect(screen.getByRole('heading',{name:'Example Valley forecast'})).toBeTruthy();
  rerender(<Harness forecasts={forecasts} now={now} showForecasts={false}/>);
  expect(screen.queryByRole('button',{name:'Community forecast · Example Valley'})).toBeNull();
  expect(screen.queryByRole('heading',{name:'Example Valley forecast'})).toBeNull();
});

it('uses the actual polygon, preserves holes, lists overlapping active warnings and removes superseded revisions',()=>{
  const second={...warning,id:'wind-v1',properties:{...warning.properties,alert_code:'WIND',alert_name_en:'Example wind warning'}};
  const expired={...warning,id:'snow',properties:{...warning.properties,alert_code:'SNOW',expiration_datetime:now.toISOString()}};
  const warnings=snapshot([warning,second,expired]);
  const {rerender}=render(<Harness warnings={warnings} now={now} warningCheckFailed/>);
  const regions:L.Polygon[]=[];
  testMap.eachLayer(l=>{if(l instanceof L.Polygon)regions.push(l);});
  expect(regions.length).toBe(2);
  const layer=regions.find(l=>l.feature?.id===warning.id)!;
  expect(layer.toGeoJSON().geometry.coordinates).toEqual(warning.geometry.coordinates);
  expect(document.querySelector('.rwp-community-forecast-marker')).toBeNull();
  act(()=>{layer.fire('click',{latlng:L.latLng(51.8,-104.8)});});
  expect(screen.getByRole('heading',{name:'Example rain warning'})).toBeTruthy();
  expect(screen.getByRole('heading',{name:'Example wind warning'})).toBeTruthy();
  expect(screen.getAllByRole('link',{name:'Original Environment Canada bulletin'}).map(a=>a.getAttribute('href'))).toEqual([
    expect.stringContaining('/items/rain-v1?f=html'),expect.stringContaining('/items/wind-v1?f=html')]);
  expect(screen.getByText(/Latest status unconfirmed/)).toBeTruthy();
  const canceled={...warning,id:'rain-ended',properties:{...warning.properties,status_en:'ended',publication_datetime:'2011-03-06T15:58:00Z'}};
  rerender(<Harness warnings={snapshot([warning,canceled])} now={now}/>);
  expect(document.querySelector('.rwp-warning-area')).toBeNull();
  expect(screen.queryByRole('heading',{name:'Example rain warning'})).toBeNull();
  rerender(<Harness warnings={warnings} now={now} showWarnings={false}/>);
  expect(document.querySelector('.rwp-warning-area')).toBeNull();
});
