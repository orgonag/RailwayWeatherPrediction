import type {Feature, FeatureCollection, Geometry, Point} from 'geojson';
import {safePublicUrl} from '../map/birch-section';
import {containsLocation, reachesDrainageEdge, type Area} from '../map/locations';

export type ArmleyReading = {at:string; flow:number|null; level:number|null};
export type ArmleyReport = {
  id:string; title:string; sourceLabel:string; sourceUrl:string; publishedAt:string; observedAt:string|null;
  kind:'social'|'bulletin'|'news'; scope:'local'|'regional'; location:string; summary:string;
  revisions?:{publishedAt:string; summary:string}[];
  scene?:{coordinates:[number,number]; uncertaintyMetres:number; method:string};
};
export type ArmleyReplay = {
  startAt:string; endExclusive:string; timezone:string; reports:ArmleyReport[]; notes:string[];
  gauge:{station:string; name:string; sourceUrl:string; status:string; stageAvailability:string; readings:ArmleyReading[]};
};
export type ArmleyDrainage = FeatureCollection & {
  drainage:{method:string; limitations:string|string[]; modelRelease:string; edgeToleranceM?:number;
    sources:{name:string; url:string; license?:string}[]};
};
export type Crossing = Feature<Point,{
  kind:'crossing'; bridgeId:string; estimatedMp:number; name:string; status:'modelled'|'unresolved'; areaKm2:number|null; note:string;
}>;

const MINUTE = 60_000;
export const HOUR = 60*MINUTE;
export const DAY = 24*HOUR;
export const WEDNESDAY = Date.parse('2026-05-06T22:00:00-06:00');
export const THURSDAY = Date.parse('2026-05-07T12:00:00-06:00');
export const localMinute = (at:number) => new Date(at-6*HOUR).toISOString().slice(0,16);
export const displayTime = (at:string|number) => new Date(at).toLocaleString('en-CA', {
  timeZone:'America/Regina', weekday:'short', month:'short', day:'numeric', hour:'numeric', minute:'2-digit',
  ...(new Date(at).getUTCSeconds()!==0 ? {second:'2-digit' as const} : {}),
});
const dated = (value:unknown) => typeof value==='string' && Number.isFinite(Date.parse(value));
const quantity = (value:unknown) => value===null || (typeof value==='number' && Number.isFinite(value));

export function parseReplay(raw:unknown):ArmleyReplay|null {
  const d=raw as ArmleyReplay|null;
  if (!d || !dated(d.startAt) || !dated(d.endExclusive) || Date.parse(d.endExclusive)<=Date.parse(d.startAt) ||
    d.timezone!=='America/Regina' || !Array.isArray(d.reports) || !d.gauge || !safePublicUrl(d.gauge.sourceUrl) ||
    !Array.isArray(d.gauge.readings) || !Array.isArray(d.notes) || !d.notes.every(s=>typeof s==='string')) return null;
  if (!d.gauge.readings.every(r=>r && dated(r.at) && quantity(r.flow) && quantity(r.level))) return null;
  if (!d.reports.every(r=>r && typeof r.id==='string' && typeof r.title==='string' && typeof r.summary==='string' &&
    typeof r.sourceLabel==='string' && typeof r.location==='string' && safePublicUrl(r.sourceUrl) &&
    ['local','regional'].includes(r.scope) && dated(r.publishedAt) && (r.observedAt===null || dated(r.observedAt)) &&
    (r.revisions===undefined || (Array.isArray(r.revisions) && r.revisions.every(v=>v && dated(v.publishedAt) &&
      Date.parse(v.publishedAt)>=Date.parse(r.publishedAt) && typeof v.summary==='string'))) &&
    (!r.scene || (Array.isArray(r.scene.coordinates) && r.scene.coordinates.length===2 &&
      r.scene.coordinates.every((n,i)=>Number.isFinite(n) && Math.abs(n)<=(i===0?180:90)) &&
      Number.isFinite(r.scene.uncertaintyMetres) && r.scene.uncertaintyMetres>=0)))) return null;
  return d;
}

export function isCrossing(feature:Feature):feature is Crossing {
  const p=feature.properties;
  return p?.kind==='crossing' && feature.geometry?.type==='Point' && typeof p.bridgeId==='string' &&
    Number.isFinite(p.estimatedMp) && ['modelled','unresolved'].includes(p.status);
}

export function parseDrainage(raw:unknown):ArmleyDrainage|null {
  const d=raw as ArmleyDrainage|null;
  if (!d || d.type!=='FeatureCollection' || !Array.isArray(d.features) ||
    !d.features.every(f=>f?.type==='Feature' && !!f.geometry && !!f.properties) ||
    !d.features.some(isCrossing) || !d.drainage || typeof d.drainage.method!=='string' ||
    !Array.isArray(d.drainage.sources) || !d.drainage.sources.every(s=>s && safePublicUrl(s.url))) return null;
  return d;
}
export function catchment(data:ArmleyDrainage|null, bridge:Crossing|undefined):Feature<Area>|undefined {
  if (bridge?.properties.status!=='modelled') return;
  return data?.features.find((f):f is Feature<Area> => f.properties?.kind==='crossing-catchment' &&
    f.properties.bridgeId===bridge.properties.bridgeId && (f.geometry.type==='Polygon' || f.geometry.type==='MultiPolygon'));
}
export function relation(report:ArmleyReport, area:Geometry|null|undefined, tolerance:number|undefined) {
  if (!report.scene) return report.scope==='regional' ? 'Regional context' : 'Local report';
  if (!area || (area.type!=='Polygon' && area.type!=='MultiPolygon') || !Number.isFinite(tolerance)) return 'Drainage link unresolved';
  const [lon,lat]=report.scene.coordinates;
  if (reachesDrainageEdge(area,report.scene.coordinates,report.scene.uncertaintyMetres+tolerance!)) return 'Near the drainage boundary';
  return containsLocation(area,{lon,lat}) ? 'Inside modelled drainage' : 'Outside modelled drainage';
}

export function boundaryExplanation(report:ArmleyReport, data:ArmleyDrainage, crossings:Crossing[]):string {
  const scene=report.scene;
  if (!scene) return '';
  const [lon,lat]=scene.coordinates;
  const centres:string[]=[];
  const near:string[]=[];
  for (const crossing of crossings) {
    const area=catchment(data,crossing)?.geometry;
    if (!area) continue;
    if (containsLocation(area,{lon,lat})) centres.push(crossing.properties.bridgeId);
    if (relation(report,area,data.drainage.edgeToleranceM)==='Near the drainage boundary') near.push(crossing.properties.bridgeId);
  }
  const radius=scene.uncertaintyMetres>=1000 ? scene.uncertaintyMetres/1000+' km' : scene.uncertaintyMetres+' m';
  const join=(ids:string[])=>new Intl.ListFormat('en-CA',{type:'conjunction'}).format(ids);
  const centre=centres.length ? 'The estimated site falls inside the modelled drainage for '+join(centres)+'. ' : '';
  return centre+'Its '+radius+' location uncertainty reaches the drainage boundary for '+join(near)+'. Rail damage at these crossings remains unconfirmed.';
}
