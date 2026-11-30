import type {Feature} from 'geojson';
import {containsLocation,type Location,type Area} from './locations';

const items = 'https://api.weather.gc.ca/collections/weather-alerts/items';
export const corridorBounds = [-113,49,-100,55] as const;
export const warningIntervalMs = 15*60_000;
export const officialWarningPage = 'https://weather.gc.ca/warnings/index_e.html';

interface AlertFields {
  alert_code:string;alert_type:string;alert_name_en:string;alert_text_en?:string|null;
  feature_id:string;feature_name_en:string;status_en:string;
  publication_datetime:string;validity_datetime:string;expiration_datetime:string;
}
export type OfficialAlert = Feature<Area,AlertFields> & {id:string};
export interface WarningSnapshot {alerts:OfficialAlert[];bounds:readonly number[];fetchedAt:string;sourceUrl:string}
export const originalBulletin = (id:string)=>items+'/'+encodeURIComponent(id)+'?f=html';

function isArea(value:unknown):value is Area {
  if(!value || typeof value!=='object')return false;
  const g=value as Area;
  const polygons=g.type==='Polygon'?[g.coordinates]:g.type==='MultiPolygon'?g.coordinates:[];
  return Array.isArray(polygons) && polygons.length>0 && polygons.every(p=>Array.isArray(p) && p.length>0 && p.every(
    ring=>Array.isArray(ring) && ring.length>=4 && ring.every(point=>Array.isArray(point) && point.length>=2 && point.slice(0,2).every(Number.isFinite))));
}

function isAlert(value:unknown):value is OfficialAlert {
  const f=value as OfficialAlert;
  if(!f || f.type!=='Feature' || typeof f.id!=='string' || !f.id || !isArea(f.geometry) || !f.properties)return false;
  const p=f.properties;
  return [p.alert_code,p.alert_type,p.alert_name_en,p.feature_id,p.feature_name_en,p.status_en].every(s=>typeof s==='string' && !!s.trim())
    && [p.publication_datetime,p.validity_datetime,p.expiration_datetime].every(s=>typeof s==='string' && /(?:Z|[+-]\d\d:\d\d)$/.test(s) && Number.isFinite(Date.parse(s)));
}

export function isWarningSnapshot(value:unknown):value is WarningSnapshot {
  const s=value as WarningSnapshot;
  return !!s && Array.isArray(s.alerts) && s.alerts.every(isAlert)
    && Array.isArray(s.bounds) && s.bounds.length===4 && s.bounds.every((n,i)=>n===corridorBounds[i])
    && typeof s.fetchedAt==='string' && Number.isFinite(Date.parse(s.fetchedAt));
}

const ended=(p:AlertFields)=>/ended|cancelled|canceled|rescind|terminat|expired/i.test(p.status_en);

export function activeWarnings(snapshot:WarningSnapshot,now:Date):OfficialAlert[] {
  // Match revisions before geography and expiry so a cancellation suppresses the old polygon.
  const latest=new Map<string,OfficialAlert>();
  for(const alert of snapshot.alerts){
    const p=alert.properties, issued=Date.parse(p.publication_datetime);
    if(issued>now.getTime() || Date.parse(p.validity_datetime)>now.getTime())continue;
    const key=JSON.stringify([p.feature_id,p.alert_code]);
    const previous=latest.get(key);
    if(!previous || issued>Date.parse(previous.properties.publication_datetime)
      || (issued===Date.parse(previous.properties.publication_datetime) && ended(p)))latest.set(key,alert);
  }
  return [...latest.values()].filter(a=>!ended(a.properties) && now.getTime()<Date.parse(a.properties.expiration_datetime));
}

export function warningsAt(snapshot:WarningSnapshot,location:Location,now:Date):OfficialAlert[]|null {
  const [w,s,e,n]=snapshot.bounds;
  if(location.lat<s || location.lat>n || location.lon<w || location.lon>e)return null;
  return activeWarnings(snapshot,now).filter(alert=>containsLocation(alert.geometry,location));
}

export async function currentWarnings(signal:AbortSignal):Promise<WarningSnapshot>{
  const sourceUrl=items+'?bbox='+corridorBounds.join(',')+'&limit=100&f=json';
  let url:string|null=sourceUrl;
  const visited=new Set<string>(), alerts=new Map<string,OfficialAlert>();
  while(url){
    if(visited.has(url) || visited.size>=30)throw Error('Incomplete warning pagination');
    visited.add(url);
    const response=await fetch(url,{signal,cache:'no-cache'});
    if(!response.ok)throw Error('Official warning service unavailable');
    const page=await response.json();
    if(page.type!=='FeatureCollection' || !Array.isArray(page.features) || !page.features.every(isAlert) || !Array.isArray(page.links))throw Error('Invalid ECCC alerts');
    for(const feature of page.features)alerts.set(feature.id,feature);
    const link=page.links.find((l:{rel:string})=>l.rel==='next');
    if(!link && typeof page.numberMatched==='number' && alerts.size<page.numberMatched)throw Error('Incomplete warning response');
    if(link){
      const next:URL=new URL(link.href,url);
      if(next.origin+next.pathname!==items)throw Error('Invalid next ECCC page');
      url=next.href;
    }else url=null;
  }
  return {fetchedAt:new Date().toISOString(),alerts:[...alerts.values()],sourceUrl,bounds:corridorBounds};
}
