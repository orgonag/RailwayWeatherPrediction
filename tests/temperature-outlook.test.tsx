// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { dailyOutlook, mergeOutlooks, parseOutlooks, temperatureAt, type TemperatureForecast } from '../src/map/temperature-outlook';
import TemperatureOutlook from '../src/components/TemperatureOutlook';
import type { TemperatureObservation } from '../src/types';
const start=Date.parse('2026-10-28T00:00:00Z'),now=new Date(start+12*3600000);
const station={id:'station',lat:51,lon:-104} as TemperatureObservation;
const forecast:TemperatureForecast={stationId:'station',fetchedAt:now.toISOString(),sourceUrl:'https://api.open-meteo.com',requestedLatitude:51,requestedLongitude:-104,gridLatitude:51,gridLongitude:-104,hourly:{time:Array.from({length:192},(_,i)=>new Date(start+i*3600000).toISOString()),temperatureC:Array.from({length:192},(_,i)=>i)}};
afterEach(cleanup);
it('uses complete CST calendar days for highs and lows, preserving missing hours',()=>{
 const days=dailyOutlook(forecast,now,7);
 expect(days).toHaveLength(7);expect(days[0].date).toBe('2026-10-28');expect(days[0].low).toBe(6);expect(days[0].high).toBe(29);
 expect(days[6].low).toBe(150);expect(days[6].high).toBe(173);
 const missing={...forecast,hourly:{...forecast.hourly,temperatureC:forecast.hourly.temperatureC.map((v,i)=>i===18?null:v)}};
 expect(dailyOutlook(missing,now,3)[0].high).toBeNull();expect(temperatureAt(missing,new Date(start+18*3600000))).toBeNull();
 expect(temperatureAt(forecast,new Date(start-3600000))).toBeNull();
 expect(dailyOutlook(forecast,new Date('2026-10-28T05:59:00Z'),3)[0].date).toBe('2026-10-27');
});
it('rejects mismatched units, locations and non-hourly times without mutating observations',()=>{
 const row={latitude:51,longitude:-104,utc_offset_seconds:0,hourly_units:{temperature_2m:'°C'},hourly:{time:['2026-10-28T00:00','2026-10-28T01:00'],temperature_2m:[1,null]}};
 expect(parseOutlooks(row,[station],now.toISOString(),'source').station.hourly.temperatureC).toEqual([1,null]);
 expect(()=>parseOutlooks({...row,utc_offset_seconds:-21600},[station],now.toISOString(),'source')).toThrow();
 expect(()=>parseOutlooks({...row,latitude:58},[station],now.toISOString(),'source')).toThrow();
 expect(()=>parseOutlooks({...row,hourly:{...row.hourly,time:['2026-10-28T00:00','2026-10-28T02:00']}},[station],now.toISOString(),'source')).toThrow();
 expect(station).toEqual({id:'station',lat:51,lon:-104});
 expect(mergeOutlooks({station:forecast},{station:{...forecast,fetchedAt:'2026-10-27T00:00:00Z'}}).station).toBe(forecast);
});
it('shows three or seven days and changes the selected forecast temperature',()=>{
 const view=render(<TemperatureOutlook forecast={forecast} now={now} at={now}/>);
 expect(screen.getAllByRole('row')).toHaveLength(4);
 fireEvent.click(screen.getByRole('button',{name:'7 days'}));expect(screen.getAllByRole('row')).toHaveLength(8);
 expect(screen.getByLabelText('Forecast temperature at selected time').textContent).toContain('12.0');
 view.rerender(<TemperatureOutlook forecast={forecast} now={now} at={new Date(start+30*3600000)}/>);
 expect(screen.getByLabelText('Forecast temperature at selected time').textContent).toContain('30.0');
});
