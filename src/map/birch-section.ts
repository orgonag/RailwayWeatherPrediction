import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import { containsLocation, type Area } from './locations';

export const SECTION_HASH = '#birch-section';
export const SECTION_START = Date.parse('2026-04-21T00:00:00-06:00');
export const SECTION_DAY = 86_400_000;
export const ELFROS_AREA = 'elfros-rm-307';
export const sectionAsset = 'STRUCTURE_1.e7879e6dfaa44bf8bc077c5fd496b2e3';

export type Drainage = FeatureCollection & {
  drainage: { method: string; areaKm2: number | null; limitations: string | string[]; sourceUrl: string;
    gaugeUpstreamM?: number; upstreamReachCount?: number; sources?: {name:string; url:string; license?:string; licenseUrl?:string}[] };
};
export type Reading = { at: string; flow: number | null; level: number | null };
export type Archive = { date: string; station: string; sourceUrl: string; readings: Reading[] };
export type Reviewed = {
  originalUrl: string; sourceUrl: string; sourceLabel: string; scope: string; summary: string;
  location: string; hazard: string; publishedAt: string; observedAt: string | null;
  sceneCoordinates?: Position | null; sceneUncertaintyM?: number | null; assetId?: string | null; areaId?: string | null;
};
export type Coverage = { id: string; label: string; status: string; detail: string; scanned: number | null };
export type Candidate = { sourceId: string; sourceUrl: string; publishedAt: string; firstSeenAt: string; reason: string };
export type ShareGroup = { originalUrl: string; publishedAt: string; count: number; context?: string };
export type Amplification = {
  date: string; sources: {originalUrl:string; sourceLabel:string; reviewedAt:string; method:string}[]; shares: ShareGroup[];
};
export function readAmplification(value: unknown): Amplification | null {
  const a = value as Amplification | null;
  if (a?.date !== '2026-04-21' || !Array.isArray(a.sources) || !Array.isArray(a.shares)) return null;
  const urls = new Set(a.sources.filter(s => s && safePublicUrl(s.originalUrl)).map(s=>s.originalUrl));
  if (urls.size !== a.sources.length || !a.shares.every(s => s && urls.has(s.originalUrl)
    && (s.context === undefined || (typeof s.context === 'string' && s.context.trim().length > 0))
    && Number.isInteger(s.count) && s.count>0 && Date.parse(s.publishedAt)>=SECTION_START && Date.parse(s.publishedAt)<SECTION_START+SECTION_DAY)) return null;
  return a;
}
export type Discovery = {
  startAt: string; endExclusive: string; checkedAt: string;
  reviewed: Reviewed[]; sources: Coverage[]; candidates: Candidate[];
  manualSearches?: { label: string; url: string }[];
};
export type Routing = 'direct' | 'upstream' | 'area' | 'review' | 'outside' | 'regional';
export const routingLabels: Record<Routing, string> = {
  direct: 'At the crossing', upstream: 'Upstream watch', area: 'Area notice', review: 'Location needs review', outside: 'Other drainage', regional:'Regional response',
};

export function safePublicUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

export function readDiscovery(value: unknown): Discovery | null {
  if (!value || typeof value !== 'object') return null;
  const d = value as Discovery;
  if (!Array.isArray(d.sources) || !Array.isArray(d.candidates) || !Array.isArray(d.reviewed)
    || !Number.isFinite(Date.parse(d.checkedAt)) || !Number.isFinite(Date.parse(d.startAt)) || !Number.isFinite(Date.parse(d.endExclusive))) return null;
  if (d.reviewed.some(p => !p || !safePublicUrl(p.originalUrl) || !safePublicUrl(p.sourceUrl) || typeof p.summary !== 'string'
    || typeof p.location !== 'string' || !Number.isFinite(Date.parse(p.publishedAt)))
    || d.sources.some(s => !s || typeof s.id !== 'string' || typeof s.label !== 'string' || typeof s.detail !== 'string')
    || d.candidates.some(c => !c || !safePublicUrl(c.sourceUrl) || !Number.isFinite(Date.parse(c.publishedAt)))) return null;
  return d;
}

export function validDrainage(value: unknown): value is Drainage {
  const data = value as Drainage | null;
  return !!data && data.type === 'FeatureCollection' && Array.isArray(data.features)
    && ['section', 'crossing', 'gauge'].every(kind => data.features.some(f => f.properties?.kind === kind && f.geometry))
    && !!data.drainage && typeof data.drainage.method === 'string';
}

export function reviewedBy(reports: Reviewed[], from: number, asOf: number): Reviewed[] {
  const seen = new Set<string>();
  return [...reports].filter(r => {
    const time = Date.parse(r.publishedAt);
    return time >= from && time <= asOf;
  }).sort((a,b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt)).filter(r => {
    if (seen.has(r.sourceUrl)) return false;
    seen.add(r.sourceUrl);
    return true;
  });
}

// A 1-arcsecond model cell at Birch is approximately 19 m wide and 31 m tall.
const BIRCH_CELL_DIAGONAL_M = 37;

function reachesDrainageEdge(area: Area, [lon, lat]: Position, radiusM: number): boolean {
  const metresPerLat = 111_200;
  const metresPerLon = metresPerLat * Math.cos(lat * Math.PI / 180);
  const polygons = area.type === 'Polygon' ? [area.coordinates] : area.coordinates;
  return polygons.some(rings => rings.some(ring => {
    for (let i = 1; i < ring.length; i++) {
      const [a, b] = [ring[i - 1], ring[i]];
      const ax = (a[0] - lon) * metresPerLon, ay = (a[1] - lat) * metresPerLat;
      const dx = (b[0] - a[0]) * metresPerLon, dy = (b[1] - a[1]) * metresPerLat;
      const squaredLength = dx * dx + dy * dy;
      const t = squaredLength ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / squaredLength)) : 0;
      if (Math.hypot(ax + t * dx, ay + t * dy) <= radiusM) return true;
    }
    return false;
  }));
}

export function routeToBirch(report: Reviewed, drainage: Drainage | null): Routing {
  if (report.scope === 'outside') return 'outside';
  if (report.scope === 'regional') return 'regional';
  if (report.scope === 'crossing' && drainage?.features.some(f=>f.properties?.kind==='crossing'
    && f.properties.sourceId===report.assetId && !!report.assetId)) return 'direct';
  if (report.scope === 'area' && report.areaId === ELFROS_AREA) return 'area';
  const coordinates = report.sceneCoordinates;
  if (report.scope !== 'located' || !Array.isArray(coordinates) || coordinates.length < 2
    || !Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1])) return 'review';
  const catchment = drainage?.features.find(f => f.properties?.kind === 'crossing-catchment')?.geometry;
  if (catchment?.type !== 'Polygon' && catchment?.type !== 'MultiPolygon') return 'review';
  if (!containsLocation(catchment, {lon: coordinates[0], lat: coordinates[1]})) return 'review';
  const uncertainty = report.sceneUncertaintyM ?? 0;
  if (!Number.isFinite(uncertainty) || uncertainty < 0) return 'review';
  return reachesDrainageEdge(catchment, coordinates, Math.max(BIRCH_CELL_DIAGONAL_M, uncertainty))
    ? 'review' : 'upstream';
}

export function readingsBy(readings: Reading[], asOf: number) {
  return readings.filter(r => Date.parse(r.at) <= asOf);
}

export function sectionClock(time: number | string) {
  return new Date(time).toLocaleTimeString('en-CA', {timeZone: 'America/Regina', hour: 'numeric', minute: '2-digit'});
}

export function isAreaFeature(value: unknown): value is Feature<Geometry> {
  const f = value as Feature | null;
  return !!f && f.type === 'Feature' && f.properties?.areaId === ELFROS_AREA
    && (f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon');
}
