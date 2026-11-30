import {useEffect, useRef, useState} from 'react';
import L from 'leaflet';
import type {FeatureCollection} from 'geojson';
import type {ArmleyDrainage, ArmleyReport, Crossing} from './ArmleyData';
import {catchment, isCrossing} from './ArmleyData';
import 'leaflet/dist/leaflet.css';

const styles:Record<string,L.PathOptions> = {
  'crossing-catchment':{color:'#146e64',fillColor:'#65b7a0',fillOpacity:.26,weight:2},
  stream:{color:'#268499',weight:2},
  section:{color:'#2f3942',weight:4},
  structure:{color:'#644739',weight:5},
  crossing:{color:'#75412c',fillColor:'#fff3db',fillOpacity:1,weight:2},
  gauge:{color:'#fff',fillColor:'#096e88',weight:2,fillOpacity:1},
};
function plain(text:string) {
  const span=document.createElement('span');
  span.textContent=text;
  return span;
}

export default function ArmleyDrainageMap({data, selected, reports, onSelect}:{
  data:ArmleyDrainage; selected:Crossing; reports:ArmleyReport[]; onSelect:(bridgeId:string)=>void;
}) {
  const container=useRef<HTMLDivElement>(null);
  const map=useRef<L.Map|null>(null);
  const [view,setView]=useState<'crossings'|'drainage'>('drainage');
  const [fit,setFit]=useState(0);
  const id=selected.properties.bridgeId;
  const polygon=catchment(data,selected);
  useEffect(()=>{
    if (!container.current) return;
    const m=L.map(container.current,{scrollWheelZoom:false});
    map.current=m;
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
      attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom:19, keepBuffer:0, updateWhenIdle:true,
    }).addTo(m);
    L.control.scale({imperial:false}).addTo(m);
    const observer=typeof ResizeObserver==='undefined' ? null : new ResizeObserver(()=>m.invalidateSize());
    observer?.observe(container.current);
    return ()=>{observer?.disconnect();m.remove();map.current=null;};
  },[]);
  useEffect(()=>{
    const m=map.current;
    if (!m) return;
    const group=L.layerGroup().addTo(m);
    if (polygon) L.geoJSON(polygon,{style:styles['crossing-catchment']})
      .bindTooltip(plain(id+' · modelled upstream area'),{sticky:true}).addTo(group);
    for (const kind of ['stream','section','structure','gauge','crossing']) {
      for (const f of data.features.filter(f=>f.properties?.kind===kind)) {
        const p=f.properties!;
        const primary=kind==='crossing' && p.bridgeId===id;
        const label=kind==='crossing' ? p.bridgeId+' · calculated mile '+Number(p.estimatedMp).toFixed(2)
          : p.name || ({gauge:'Armley river gauge',stream:'Mapped watercourse',structure:'Mapped bridge',section:'Tisdale Subdivision'}[kind]);
        const style=primary ? {...styles.crossing,fillColor:'#ab4b27',color:'#fff',weight:2} : styles[kind];
        const layer=L.geoJSON(f,{style, pointToLayer:(_,ll)=>L.circleMarker(ll,{...style,radius:primary ? 8 : 5})})
          .bindTooltip(plain(label),{sticky:kind!=='crossing'}).addTo(group);
        if (kind==='crossing') layer.on('click',()=>onSelect(p.bridgeId));
      }
    }
    return ()=>{group.remove();};
  },[data,id,polygon,onSelect]);
  useEffect(()=>{
    const m=map.current;
    if (!m) return;
    const group=L.layerGroup().addTo(m);
    for (const report of reports) {
      if (!report.scene) continue;
      const [lon,lat]=report.scene.coordinates;
      const style={color:'#934b11',weight:1.5,fillColor:'#eeb55c',fillOpacity:.16};
      if (report.scene.uncertaintyMetres>0) {
        L.circle([lat,lon],{...style,radius:report.scene.uncertaintyMetres,dashArray:'4 4'}).addTo(group);
      }
      L.circleMarker([lat,lon],{...style,radius:4,fillOpacity:1})
        .bindTooltip(plain(report.location),{direction:'top'}).addTo(group);
    }
    return ()=>{group.remove();};
  },[reports]);
  const sceneBounds=L.latLngBounds([]);
  for (const {scene} of reports) {
    if (scene) sceneBounds.extend(L.latLng(scene.coordinates[1],scene.coordinates[0]).toBounds(2*scene.uncertaintyMetres));
  }
  const south=sceneBounds.isValid()?sceneBounds.getSouth():null;
  const west=sceneBounds.isValid()?sceneBounds.getWest():null;
  const north=sceneBounds.isValid()?sceneBounds.getNorth():null;
  const east=sceneBounds.isValid()?sceneBounds.getEast():null;
  useEffect(()=>{
    const m=map.current;
    if (!m) return;
    const overview=data.features.filter(f=>isCrossing(f) || f.properties?.kind==='gauge');
    const showDrainage=view==='drainage' && polygon;
    const targets=showDrainage ? [polygon,selected] : overview;
    const bounds=L.geoJSON({type:'FeatureCollection',features:targets} as FeatureCollection).getBounds();
    if (!showDrainage && south!==null && west!==null && north!==null && east!==null) {
      bounds.extend([[south,west],[north,east]]);
    }
    if (bounds.isValid()) m.fitBounds(bounds,{padding:[20,22],maxZoom:15,animate:false});
  },[data,view,selected,polygon,fit,south,west,north,east]);
  const activeView=polygon ? view : 'crossings';
  return <section className="birch-map-panel" aria-label="Armley crossing map">
    <div className="birch-map armley-map" role="region" aria-label={'Rail bridges and drainage near Armley, selected '+id} ref={container}/>
    <div className="birch-map-picker" role="group" aria-label="Map extent">
      {(['crossings','drainage'] as const).map(v=><button key={v} aria-pressed={activeView===v}
        disabled={v==='drainage' && !polygon} onClick={()=>{setView(v);setFit(n=>n+1);}}>
        {v==='drainage'?'Selected drainage':'All bridges'}</button>)}
    </div>
    <div className="birch-legend">
      {polygon && <span><i className="birch-key-basin"/>Modelled upstream area</span>}
      <span><i className="birch-key-rail"/>Railway</span><span><i className="armley-key-bridge"/>Selected bridge</span>
      <span><i className="birch-key-water"/>Watercourse</span><span><i className="birch-key-gauge"/>Gauge</span>
      {reports.some(r=>r.scene) && <span><i className="armley-key-scene"/>Reported site and uncertainty</span>}
    </div>
  </section>;
}
