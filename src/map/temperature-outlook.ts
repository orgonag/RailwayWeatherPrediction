import type { TemperatureObservation } from '../types';
import { HOUR, hourDate } from './weather';

export interface TemperatureForecast {
  stationId:string;fetchedAt:string;sourceUrl:string;
  requestedLatitude:number;requestedLongitude:number;gridLatitude:number;gridLongitude:number;
  hourly:{time:string[];temperatureC:(number|null)[]};
}
export interface TemperatureForecastSnapshot {fetchedAt:string;stations:Record<string,TemperatureForecast>}
const endpoint='https://api.open-meteo.com/v1/forecast';
const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value);
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
export const localDay=(date:Date)=>new Date(date.getTime()-6*HOUR).toISOString().slice(0,10);
export function outlookFresh(point:TemperatureForecast|undefined,now:Date):boolean {
  const fetched=Date.parse(point?.fetchedAt??'');return Number.isFinite(fetched)&&fetched<=now.getTime()+HOUR&&now.getTime()-fetched<=6*HOUR;
}
export function temperatureAt(point:TemperatureForecast|undefined,at:Date):number|null {
  const index=point?.hourly.time.indexOf(hourDate(at).toISOString())??-1;
  const value=index>=0?point?.hourly.temperatureC[index]:null;return finite(value)?value:null;
}
export function dailyOutlook(point:TemperatureForecast|undefined,now:Date,days:3|7) {
  const first=Date.parse(localDay(now)+'T00:00:00-06:00');
  return Array.from({length:days},(_,i)=>{
    const start=new Date(first+i*24*HOUR),values=Array.from({length:24},(_,h)=>temperatureAt(point,new Date(start.getTime()+h*HOUR)));
    const complete=values.every(finite);
    return {date:localDay(start),start,low:complete?Math.min(...values as number[]):null,high:complete?Math.max(...values as number[]):null};
  });
}
export function mergeOutlooks(previous:Record<string,TemperatureForecast>,next:Record<string,TemperatureForecast>) {
  const merged={...previous};for(const [id,value] of Object.entries(next))if(!merged[id]||Date.parse(value.fetchedAt)>=Date.parse(merged[id].fetchedAt))merged[id]=value;return merged;
}
export function parseOutlooks(raw:unknown,stations:TemperatureObservation[],fetchedAt:string,sourceUrl:string):Record<string,TemperatureForecast> {
  const rows=Array.isArray(raw)?raw:[raw];if(rows.length!==stations.length)throw Error('Temperature forecast locations do not match.');
  return Object.fromEntries(rows.map((row,i)=>{
    if(!object(row)||!object(row.hourly)||!object(row.hourly_units)||row.hourly_units.temperature_2m!=='°C'||row.utc_offset_seconds!==0||!finite(row.latitude)||!finite(row.longitude))throw Error('Invalid temperature forecast units or location.');
    const station=stations[i],time=row.hourly.time,values=row.hourly.temperature_2m;
    if(Math.abs(row.latitude-station.lat)>1||Math.abs(row.longitude-station.lon)>1)throw Error('Temperature forecast grid is outside the requested area.');
    if(!Array.isArray(time)||time.length<1||time.length>300||!Array.isArray(values)||values.length!==time.length||values.some(v=>v!==null&&!finite(v)))throw Error('Invalid hourly temperature forecast.');
    const times=time.map(t=>{if(typeof t!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:Z)?$/.test(t)||!Number.isFinite(Date.parse(t.endsWith('Z')?t:t+'Z')))throw Error('Invalid forecast time.');const iso=new Date(t.endsWith('Z')?t:t+'Z').toISOString();if(iso.slice(0,16)!==t.slice(0,16)||iso.slice(14,23)!=='00:00.000')throw Error('Invalid forecast hour.');return iso;});
    if(times.some((t,j)=>j>0&&Date.parse(t)-Date.parse(times[j-1])!==HOUR))throw Error('Non-hourly temperature forecast.');
    return [station.id,{stationId:station.id,fetchedAt,sourceUrl,requestedLatitude:station.lat,requestedLongitude:station.lon,gridLatitude:row.latitude,gridLongitude:row.longitude,hourly:{time:times,temperatureC:values as (number|null)[]}}];
  }));
}
/** Eight UTC days provide seven complete CST days plus the next 168 forecast hours. */
export async function refreshOutlooks(stations:TemperatureObservation[],signal?:AbortSignal):Promise<Record<string,TemperatureForecast>> {
  if(!stations.length||stations.length>10)throw Error('Choose 1–10 weather stations.');
  const query=new URLSearchParams({latitude:stations.map(s=>s.lat).join(','),longitude:stations.map(s=>s.lon).join(','),hourly:'temperature_2m',forecast_days:'8',past_days:'1',timezone:'GMT',temperature_unit:'celsius'});
  const url=endpoint+'?'+query,controller=new AbortController(),abort=()=>controller.abort();
  if(signal?.aborted)controller.abort();signal?.addEventListener('abort',abort,{once:true});const timer=setTimeout(abort,25000);
  try{const response=await fetch(url,{signal:controller.signal});if(!response.ok)throw Error('Temperature forecast update failed.');return parseOutlooks(await response.json(),stations,new Date().toISOString(),url);}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
