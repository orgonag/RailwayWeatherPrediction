import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import type { Feature, FeatureCollection } from 'geojson';
import 'leaflet/dist/leaflet.css';
import type { Drainage, Reviewed } from '../map/birch-section';

const styles: Record<string, L.PathOptions> = {
  'crossing-catchment': {color: '#146e64', fillColor: '#65b7a0', fillOpacity: .22, weight: 2},
  'gauge-catchment': {color: '#287b87', fillOpacity: .07, dashArray: '6 5', weight: 1.5},
  'upstream-network': {color: '#268499', weight: 1.6, opacity: .8},
  creek: {color: '#157b95', weight: 3},
  section: {color: '#263d4d', weight: 6},
  crossing: {color: '#a53d26', weight: 6, fillOpacity: 1},
  gauge: {color: '#fff', fillColor: '#167383', fillOpacity: 1, weight: 2},
};
const labels: Record<string,string> = {
  'crossing-catchment': 'Modelled area draining to the crossing', 'gauge-catchment': 'Published gauge catchment',
  'upstream-network': 'Mapped upstream watercourse', creek: 'Birch Creek', section: 'Wynyard · calculated miles 99–100',
  crossing: 'Candidate rail crossing', gauge: 'Birch Creek gauge',
};
function textNode(text: string) {
  const span = document.createElement('span');
  span.textContent = text;
  return span;
}

export default function BirchDrainageMap({data, area, areaVisible, reports}: {
  data: Drainage; area: Feature | null; areaVisible: boolean; reports: Reviewed[];
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [view, setView] = useState<'drainage'|'crossing'>('drainage');
  const [fitRequest, setFitRequest] = useState(0);
  useEffect(() => {
    if (!container.current) return;
    const m = L.map(container.current, {scrollWheelZoom: false});
    map.current = m;
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom:19, keepBuffer:0, updateWhenIdle:true,
    }).addTo(m);
    L.control.scale({imperial:false}).addTo(m);
    const obs = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => m.invalidateSize());
    obs?.observe(container.current);
    return () => { obs?.disconnect(); m.remove(); map.current = null; };
  }, []);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const group = L.layerGroup().addTo(m);
    for (const kind of Object.keys(styles)) {
      for (const f of data.features.filter(f => f.properties?.kind === kind)) {
        L.geoJSON(f, {
          style: styles[kind],
          pointToLayer: (_,ll) => L.circleMarker(ll, {...styles[kind], radius: kind === 'crossing' ? 6 : 5}),
        }).bindTooltip(textNode(labels[kind]), {sticky:true}).addTo(group);
      }
    }
    return () => { group.remove(); };
  }, [data]);
  useEffect(() => {
    if (!map.current || !areaVisible || !area) return;
    const outline = L.geoJSON(area, {style:{color:'#946716',fillColor:'#e6b84a',weight:2,fillOpacity:.15,dashArray:'6 4'}})
      .bindTooltip('RM of Elfros · reported area').addTo(map.current);
    outline.bringToBack();
    return () => { outline.remove(); };
  }, [area, areaVisible]);
  useEffect(() => {
    if (!map.current) return;
    const group = L.layerGroup().addTo(map.current);
    for (const r of reports) {
      if (r.scope !== 'located' || !r.sceneCoordinates?.every(Number.isFinite)) continue;
      const [lon,lat] = r.sceneCoordinates;
      if (Math.abs(lon)>180 || Math.abs(lat)>90) continue;
      L.circleMarker([lat,lon], {color:'#7d3725',fillColor:'#dc774d',fillOpacity:1,radius:5,weight:2})
        .bindTooltip(textNode(r.location)).addTo(group);
    }
    return () => { group.remove(); };
  }, [reports]);
  useEffect(() => {
    if (!map.current) return;
    const layers = data.features.filter(f => view === 'crossing'
      ? ['crossing','section','gauge'].includes(f.properties?.kind)
      : Object.hasOwn(styles, f.properties?.kind));
    const collection: FeatureCollection = {type:'FeatureCollection', features:layers};
    const bounds = L.geoJSON(collection).getBounds();
    if (bounds.isValid()) map.current.fitBounds(bounds, {padding:[18,18], maxZoom:view === 'crossing' ? 16 : 11, animate:false});
  }, [data, view, fitRequest]);
  const polygon = data.features.some(f => f.properties?.kind === 'crossing-catchment');
  return <section className="birch-map-panel" aria-label="Section drainage map">
    <div className="birch-map" ref={container} role="region" aria-label="Birch Creek drainage and rail section"/>
    <div className="birch-map-picker" role="group" aria-label="Map extent">
      {(['drainage','crossing'] as const).map(v => <button key={v} aria-pressed={view===v}
        onClick={() => {setView(v); setFitRequest(n=>n+1);}}>{v==='drainage'?'Drainage area':'Rail crossing'}</button>)}
    </div>
    <div className="birch-legend">
      {polygon && <span><i className="birch-key-basin"/>Crossing catchment · modelled</span>}
      <span><i className="birch-key-water"/>Mapped watercourse</span>
      <span><i className="birch-key-rail"/>Track section</span>
      <span><i className="birch-key-site"/>Crossing</span>
      <span><i className="birch-key-gauge"/>Gauge</span>
      {areaVisible && <span><i className="birch-key-area"/>RM notice area</span>}
    </div>
  </section>;
}
