// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import type { MapProps } from '../src/map/contracts';
import { temperatureAt } from '../src/map/temperature-outlook';
vi.mock('../src/components/TrackMap',()=>({default:(p:MapProps)=><div><output data-testid='marker'>{p.temperatureForecasts?temperatureAt(p.temperatureForecasts.station,p.temperatureAt!):p.observations?.[0]?.temperatureC}</output><button onClick={()=>p.onWeatherFrame?.({key:`${p.weatherLayer?.id}:${p.weatherLayer?.runTime}:${p.layerTime}`,status:'ready',displayedTime:p.layerTime!})}>Image ready</button><button onClick={()=>p.onWeatherFrame?.({key:`${p.weatherLayer?.id}:${p.weatherLayer?.runTime}:${p.layerTime}`,status:'loading',displayedTime:'2026-10-28T12:00:00.000Z'})}>Image loading</button></div>}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.useRealTimers();});
it('keeps observations separate and holds forecast temperatures at the visible image time while buffering',async()=>{
 const now='2026-10-28T12:00:00.000Z';vi.setSystemTime(new Date(now));
 const station={id:'station',name:'Test weather station',lat:51,lon:-104,temperatureC:-4,observedAt:now,provider:'ECCC',sourceUrl:'https://weather.gc.ca',quality:'Passed'};
 const times=Array.from({length:216},(_,i)=>new Date(Date.parse(now)+(i-12)*3600000).toISOString());
 const forecast={stationId:'station',fetchedAt:now,hourly:{time:times,temperatureC:times.map((_,i)=>i-12)}};
 const product={id:'precip-type',status:'available',times,runTime:now,wmsLayer:'type'};
 const network={metadata:{},samples:[],subdivisions:[],tracks:{type:'FeatureCollection',features:[]},assets:{type:'FeatureCollection',features:[]}};
 vi.stubGlobal('fetch',async(url:string)=>{const path=String(url);if(path.endsWith('network.json'))return Response.json(network);if(path.endsWith('temperature-observations.json'))return Response.json({stations:[station]});if(path.endsWith('temperature-forecast.json'))return Response.json({stations:{station:forecast},fetchedAt:now});if(path.endsWith('map-layers.json'))return Response.json({products:{precipitationType:product},fetchedAt:now});if(path.endsWith('.geojson'))return Response.json({type:'FeatureCollection',features:[]});if(path.endsWith('weather.json'))return Response.json({points:{},fetchedAt:now});return Response.json({gauges:[],basins:[]});});
 window.history.replaceState(null,'','#map');
 render(<App/>);await screen.findByText('-4');
 fireEvent.click(screen.getByRole('button',{name:'More tools'}));
 fireEvent.click(screen.getByRole('button',{name:'Outlook'}));await screen.findByLabelText('Forecast temperature at selected time');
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
