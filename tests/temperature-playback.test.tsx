// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import type { MapProps } from '../src/map/contracts';
import { temperatureAt } from '../src/map/temperature-outlook';
vi.mock('../src/components/TrackMap',()=>({default:(p:MapProps)=><div><output data-testid='marker'>{p.temperatureForecasts?temperatureAt(p.temperatureForecasts.station,p.temperatureAt!):p.observations?.[0]?.temperatureC}</output><button onClick={()=>p.onWeatherFrame?.({key:`${p.weatherLayer?.id}:${p.weatherLayer?.runTime}:${p.layerTime}`,status:'ready',displayedTime:p.layerTime!})}>Image ready</button><button onClick={()=>p.onWeatherFrame?.({key:`${p.weatherLayer?.id}:${p.weatherLayer?.runTime}:${p.layerTime}`,status:'loading',displayedTime:'2026-10-28T12:00:00.000Z'})}>Image loading</button></div>}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.useRealTimers();});
async function openMap(hash='#map'){
 const now='2026-10-28T12:00:00.000Z';vi.setSystemTime(new Date(now));
 const station={id:'station',name:'Test weather station',lat:53.7,lon:-105.1,temperatureC:-4,observedAt:now,provider:'ECCC',sourceUrl:'https://weather.gc.ca',quality:'Passed'};
 const local={...station,id:'local',name:'Northern instrument',lat:54,lon:-105};
 const times=Array.from({length:216},(_,i)=>new Date(Date.parse(now)+(i-12)*3600000).toISOString());
 const forecast={stationId:'station',fetchedAt:now,hourly:{time:times,temperatureC:times.map((_,i)=>i-12)}};
 const product={id:'precip-type',status:'available',times,runTime:now,wmsLayer:'type'};
 const sample={id:'sample',chainId:'track',subdivision:'route',lat:54.1,lon:-105,positionKm:0,mp:null};
 const asset={type:'Feature',properties:{id:'bridge',subdivision:'route',kind:'bridge',name:'Test bridge',mp:null},geometry:{type:'LineString',coordinates:[[-105.01,53.99],[-104.99,54.01]]}};
 const network={metadata:{},samples:[sample],subdivisions:[{id:'route',name:'Test subdivision'}],tracks:{type:'FeatureCollection',features:[]},assets:{type:'FeatureCollection',features:[asset]}};
 const gauge={station:'near',name:'Test stream gauge',lat:54.01,lon:-105,time:null,levelM:null,dischargeM3s:null,previousTime:null,previousLevelM:null};
 vi.stubGlobal('fetch',async(url:string)=>{
   const path=String(url);
   if(path.endsWith('network.json'))return Response.json(network);
   if(path.endsWith('temperature-observations.json'))return Response.json({stations:[station,local]});
   if(path.endsWith('temperature-forecast.json'))return Response.json({stations:{station:forecast,local:{...forecast,stationId:'local'}},fetchedAt:now});
   if(path.endsWith('map-layers.json'))return Response.json({products:{precipitationType:product},fetchedAt:now});
   if(path.endsWith('.geojson'))return Response.json({type:'FeatureCollection',features:[]});
   if(path.endsWith('weather.json'))return Response.json({points:{},fetchedAt:now});
   if(path.endsWith('gauges.json'))return Response.json({fetchedAt:now,gauges:[gauge,{...gauge,station:'remote',lat:59}]});
   return Response.json({gauges:[],basins:[]});
 });
 window.history.replaceState(null,'',hash);
 render(<App/>);await screen.findByTestId('marker');
 await screen.findByRole('option',{name:'Test subdivision'});
}
function openOutlook(){
 fireEvent.click(screen.getByRole('button',{name:'More tools'}));
 fireEvent.click(screen.getByRole('button',{name:'Temperature outlook'}));
}
it('keeps observations separate and holds forecast temperatures at the visible image time while buffering',async()=>{
 await openMap();await screen.findByText('-4');
 openOutlook();
 expect(screen.queryByLabelText('Selected location dashboard')).toBeNull();
 expect(screen.getByLabelText('Forecast hour offset')).toBeTruthy();
 const search=screen.getByRole('searchbox',{name:'Find a location'});
 fireEvent.change(search,{target:{value:'Test weather station'}});
 fireEvent.click(screen.getByRole('button',{name:/Test weather station/}));
 await screen.findByLabelText('Forecast temperature at selected time');
 expect(screen.getByLabelText('Observed temperature').textContent).toContain('-4');
 fireEvent.change(screen.getByLabelText('Forecast hour offset'),{target:{value:168}});expect(screen.getByTestId('marker').textContent).toBe('168');
 fireEvent.click(screen.getByRole('button',{name:'Map layers'}));
 fireEvent.change(screen.getByLabelText('Weather layer'),{target:{value:'precipitation'}});
 expect((screen.getByLabelText('Forecast hour offset') as HTMLInputElement).value).toBe('72');
 fireEvent.change(screen.getByLabelText('Forecast hour offset'),{target:{value:0}});
 fireEvent.click(screen.getByText('Image ready'));expect(screen.getByTestId('marker').textContent).toBe('0');
 fireEvent.change(screen.getByLabelText('Forecast hour offset'),{target:{value:3}});fireEvent.click(screen.getByText('Image loading'));
 expect(screen.getByTestId('marker').textContent).toBe('0');
 fireEvent.click(screen.getByText('Image ready'));expect(screen.getByTestId('marker').textContent).toBe('3');
 expect(screen.getByLabelText('Observed temperature').textContent).toContain('-4');
 // Temperature-only playback does not wait for a raster that does not exist.
 fireEvent.change(screen.getByLabelText('Weather layer'),{target:{value:'temperature'}});
 vi.useFakeTimers();fireEvent.click(screen.getByRole('button',{name:'Play weather animation'}));
 await act(async()=>{await vi.advanceTimersByTimeAsync(1600);});expect(screen.getByTestId('marker').textContent).toBe('6');
});

it.each(['observation/local','gauge/near'])('uses the local station for %s when opening Outlook',async target=>{
 await openMap('#map/'+target);
 openOutlook();
 expect((await screen.findByRole('combobox',{name:'Weather station'}) as HTMLSelectElement).value).toBe('local');
 expect(screen.getByLabelText('Forecast hour offset')).toBeTruthy();
});

it('keeps a selected subdivision in view when opening Outlook',async()=>{
 await openMap('#map/subdivision/route');
 openOutlook();
 expect((screen.getByRole('combobox',{name:'Subdivision'}) as HTMLSelectElement).value).toBe('route');
 expect(screen.queryByLabelText('Selected location dashboard')).toBeNull();
 expect(screen.getByLabelText('Forecast hour offset')).toBeTruthy();
});

it('keeps the selected gauge when every forecast station is too far away',async()=>{
 await openMap('#map/gauge/remote');
 openOutlook();
 expect(screen.getByRole('heading',{name:'Test stream gauge'})).toBeTruthy();
 expect(screen.queryByRole('combobox',{name:'Weather station'})).toBeNull();
 expect(screen.getByLabelText('Forecast hour offset')).toBeTruthy();
});

it('uses the location of a selected bridge for its outlook',async()=>{
 await openMap();
 fireEvent.change(screen.getByRole('searchbox',{name:'Find a location'}),{target:{value:'Test bridge'}});
 fireEvent.click(await screen.findByRole('button',{name:/Test bridge/}));
 openOutlook();
 expect((await screen.findByRole('combobox',{name:'Weather station'}) as HTMLSelectElement).value).toBe('local');
});
