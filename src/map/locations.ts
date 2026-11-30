import type { MultiPolygon, Polygon, Position } from 'geojson';

export interface Location {lat:number;lon:number}
export type Area = Polygon | MultiPolygon;

function inRing(lon:number,lat:number,ring:Position[]):boolean {
  let inside=false,previous=ring[ring.length-1];
  for(const current of ring){
    const [x1,y1]=previous,[x2,y2]=current;
    if((y1>lat)!==(y2>lat) && lon<(x2-x1)*(lat-y1)/(y2-y1)+x1) inside=!inside;
    previous=current;
  }
  return inside;
}

export function containsLocation(area:Area, location:Location):boolean {
  const polygons = area.type === 'Polygon' ? [area.coordinates] : area.coordinates;
  return polygons.some(([outer,...holes]) => inRing(location.lon,location.lat,outer)
    && !holes.some(hole => inRing(location.lon,location.lat,hole)));
}

export function reachesDrainageEdge(area: Area, [lon, lat]: Position, radiusM: number): boolean {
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

export function nearestLocation<T extends Location>(location:Location,items:T[],maxKm:number) {
  const radians = Math.PI / 180;
  let nearest:{item:T;km:number}|null = null;
  for(const item of items){
    const a = Math.sin((item.lat-location.lat)*radians/2)**2 + Math.cos(location.lat*radians)
      * Math.cos(item.lat*radians) * Math.sin((item.lon-location.lon)*radians/2)**2;
    const km = 12742 * Math.asin(Math.sqrt(Math.min(1,a)));
    if(km<=maxKm && (!nearest || km<nearest.km)) nearest={item,km};
  }
  return nearest;
}
