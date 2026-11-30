import type {Gauge, Sample, TemperatureObservation, WeatherSnapshot} from '../types';
import type {CommunityForecast} from '../components/OfficialForecast';
import {nearestLocation, type Location} from './locations';
import {savedSubdivision} from './workspace-route';
import {HOUR} from './weather';

export interface DailyLocations {
  subdivisions: {name:string; extent:string}[];
  samples: Sample[];
}
const object=(v:unknown):v is Record<string, unknown>=>v!==null && typeof v==='object' && !Array.isArray(v);
const namedPoint=(v:unknown)=>object(v) && typeof v.name==='string' && Number.isFinite(v.lat) && Number.isFinite(v.lon);
export function parseLocations(raw:unknown):DailyLocations|null {
  if (!object(raw) || !Array.isArray(raw.subdivisions) || !Array.isArray(raw.samples)) return null;
  const subdivisions=raw.subdivisions.filter(s=>object(s) && typeof s.name==='string' && typeof s.extent==='string');
  const samples=raw.samples.filter(s=>object(s) && typeof s.id==='string' && typeof s.subdivision==='string'
    && typeof s.chainId==='string' && Number.isFinite(s.lat) && Number.isFinite(s.lon) && Number.isFinite(s.positionKm)
    && (s.mp===null || Number.isFinite(s.mp)) && subdivisions.some(d=>d.name===s.subdivision));
  const covered=subdivisions.filter(d=>samples.some(s=>s.subdivision===d.name));
  return covered.length ? {subdivisions:covered,samples} : null;
}

export function parseStations(raw:unknown):TemperatureObservation[]|null {
  return object(raw) && Array.isArray(raw.stations) ? raw.stations.filter(s=>namedPoint(s) && typeof s.id==='string') : null;
}
export function parseGauges(raw:unknown):Gauge[]|null {
  return object(raw) && Array.isArray(raw.gauges) ? raw.gauges.filter(s=>namedPoint(s) && typeof s.station==='string') : null;
}
export function parseWeather(raw:unknown):WeatherSnapshot|null {
  return object(raw) && object(raw.points) ? raw as unknown as WeatherSnapshot : null;
}
export function parseCommunities(raw:unknown):CommunityForecast[]|null {
  return object(raw) && Array.isArray(raw.forecasts) ? raw.forecasts.filter(f=>namedPoint(f) &&
    Array.isArray(f.periods) && f.periods.every((p:unknown)=>object(p) && typeof p.name==='string' && typeof p.summary==='string')) : null;
}

export function observationAge(time:string|null,now:Date):number|null {
  if (!time) return null;
  const age=now.valueOf()-Date.parse(time);
  return Number.isFinite(age) && age>=0 ? age : null;
}
export function ageLabel(age:number) {
  if (age<60_000) return 'Just now';
  if (age<HOUR) return Math.floor(age/60_000)+' min ago';
  if (age<24*HOUR) return Math.floor(age/HOUR)+' h ago';
  return Math.floor(age/(24*HOUR))+' d ago';
}
export function chosenSample(catalogue:DailyLocations,savedId:string|null) {
  const subdivision=savedSubdivision();
  return catalogue.samples.find(s=>s.id===savedId && (!subdivision || s.subdivision===subdivision))
    ?? catalogue.samples.find(s=>s.subdivision===subdivision)
    ?? catalogue.samples.find(s=>s.subdivision==='Wynyard') ?? catalogue.samples[0];
}

export function locationLabel(sample:Sample, route:Sample[], communities:CommunityForecast[], gauges:Gauge[], stations:TemperatureObservation[]) {
  const place=nearestLocation(sample,communities,12)
    ?? nearestLocation<Location & {name:string}>(sample,[...gauges,...stations],25);
  const chains=[...new Set(route.map(s=>s.chainId))];
  const position=sample.mp!==null ? 'Calc. mile '+Number(sample.mp.toFixed(1)) :
    (chains.length>1?'Chain '+(chains.indexOf(sample.chainId)+1)+' · ':'')+'km '+Number(sample.positionKm.toFixed(1));
  return place ? place.item.name+' · '+position : position;
}

export function nearbyReading<T extends Location>(place:Location, rows:T[], radiusKm:number,
  readingTime:(row:T)=>string|null, maxHours:number, now:Date) {
  const dated=rows.filter(r=>observationAge(readingTime(r),now)!==null);
  const current=dated.filter(r=>observationAge(readingTime(r),now)!<=maxHours*HOUR);
  return nearestLocation(place,current,radiusKm) ?? nearestLocation(place,dated,radiusKm) ?? nearestLocation(place,rows,radiusKm);
}
