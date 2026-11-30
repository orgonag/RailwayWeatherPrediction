import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import type { Feature, FeatureCollection, Polygon } from 'geojson';
import type { MapProps, WeatherFrameState } from '../map/contracts';
import {featureFacts, type MapFeature, type PopupFacts} from '../map/feature-popup';
import {forecastAvailable, useOfficialWeatherLayers} from '../map/official-weather-layers';
import { temperatureAt } from '../map/temperature-outlook';
import { fmt, timeLabel } from '../lib/presentation';
import { TERRAIN_WMS, TERRAIN_LAYER, FLOW_WMS, FLOW_LAYERS, FLOW_MIN_ZOOM } from '../map/terrain';
import saskatchewanBoundary from '../map/saskatchewan-boundary.json';
import 'leaflet/dist/leaflet.css';
import './track-map.css';

type Groups = Record<'rail'|'labels'|'gauges'|'basins'|'snow'|'assets'|'regional'|'observations',L.LayerGroup>;
const provinceOutline=saskatchewanBoundary as Feature<Polygon>;
const provinceBounds=L.geoJSON(provinceOutline).getBounds();
const individualZoom=8;
const textNode=(text:string,className='')=>{
  const element=document.createElement('span');
  element.textContent=text;
  if(className)element.className=className;
  return element;
};
function accessible(layer:L.Marker|L.Path,label:string,select:()=>void){
  const element=layer.getElement();
  if(!element)return;
  element.setAttribute('role','button');
  element.setAttribute('tabindex','0');
  element.setAttribute('aria-label',label);
  element.addEventListener('keydown',event=>{
    const key=(event as KeyboardEvent).key;
    if(key==='Enter'||key===' '){event.preventDefault();event.stopPropagation();select();}
  });
}
interface ActivePopup {
  kind:MapFeature; id:string; position:L.LatLng; layer:L.Popup; facts:HTMLElement; last:string;
}
function fitFeaturePopup(popup:L.Popup,content:HTMLElement,m:L.Map) {
  const size=m.getSize();
  const top=size.x<=700 || window.innerHeight<=520 ? 12 : 70;
  const bottom=18;
  // Leaflet measures the wrapper separately from the content margins and pointer.
  const available=size.y-top-bottom-54;
  content.style.maxHeight=Math.max(44,Math.min(480,available))+'px';
  popup.options.maxWidth=Math.max(120,Math.min(320,size.x-64));
  popup.options.minWidth=Math.min(190,popup.options.maxWidth);
  popup.options.autoPanPaddingTopLeft=L.point(12,top);
  popup.options.autoPanPaddingBottomRight=L.point(12,bottom);
}
function updateFeaturePopup(active:ActivePopup) {
  const focused=document.activeElement;
  const restoreFocus=focused instanceof HTMLElement && active.layer.getElement()?.contains(focused);
  const scroll=active.facts.scrollTop;
  active.layer.update();
  active.facts.tabIndex=active.facts.scrollHeight>active.facts.clientHeight?0:-1;
  active.facts.scrollTop=scroll;
  if(restoreFocus)focused.focus({preventScroll:true});
}
function writeFacts(node:HTMLElement,data:PopupFacts) {
  const category=document.createElement('p');category.className='rwp-popup-category';category.textContent=data.category;
  const title=document.createElement('h3');title.textContent=data.title;
  const lines=data.lines.map(line=>{const p=document.createElement('p');p.textContent=line;return p;});
  node.replaceChildren(category,title,...lines);
}
function layerPosition(layer:L.Layer):L.LatLng {
  if ('getLatLng' in layer) return (layer as L.Marker).getLatLng();
  return (layer as L.Polygon).getCenter();
}
function visibleRailPosition(m:L.Map,line:L.Polyline) {
  const centre=m.getSize().divideBy(2);
  const closest=line.closestLayerPoint(m.containerPointToLayerPoint(centre));
  const screen=L.bounds(L.point(0,0),m.getSize());
  if(closest && screen.contains(m.layerPointToContainerPoint(closest)))return m.layerPointToLatLng(closest);
  // A rendered part in Leaflet's pan margin can be closer than a visible segment in a corner.
  const vertices=line.getLatLngs() as L.LatLng[];
  let last=m.latLngToContainerPoint(vertices[0]),best:L.Point|undefined,distance=Infinity;
  for(const vertex of vertices.slice(1)){
    const next=m.latLngToContainerPoint(vertex),clipped=L.LineUtil.clipSegment(last,next,screen);
    if(clipped){
      const candidate=L.LineUtil.closestPointOnSegment(centre,clipped[0],clipped[1]),delta=centre.distanceTo(candidate);
      if(delta<distance){best=candidate;distance=delta;}
    }
    last=next;
  }
  return best?m.containerPointToLatLng(best):line.getCenter();
}
function iconMarker(latlng:L.LatLngExpression,className:string,content:HTMLElement,pane:string,size:number,height=size){
  return L.marker(latlng,{pane,keyboard:true,riseOnHover:true,icon:L.divIcon({className,html:content,iconSize:[size,height],iconAnchor:[size/2,height/2]})});
}
function wmsEndpoint(source:string){
  const url=new URL(source);
  // The source may be the advertised capabilities URL; GetMap owns these parameters.
  for(const key of [...url.searchParams.keys()])if(['service','request','version','layer','layers','style','styles','time','dim_reference_time'].includes(key.toLowerCase()))url.searchParams.delete(key);
  return url.toString();
}

export default function TrackMap(props:MapProps){
  const container=useRef<HTMLDivElement>(null),map=useRef<L.Map|null>(null),groups=useRef<Groups|null>(null);
  const current=useRef(props);current.current=props;
  const activePopup=useRef<ActivePopup|null>(null);
  const lastFit=useRef(''),lastSelection=useRef<string|null>(null);
  const displayed=useRef<{tile:L.TileLayer.WMS;time:string;product:string}|null>(null);
  const [terrainError,setTerrainError]=useState(false),[flowError,setFlowError]=useState(false),[flowZoomed,setFlowZoomed]=useState(false);
  const [weatherStatus,setWeatherStatus]=useState<string|null>(null);
  const [overviewZoom,setOverviewZoom]=useState<number|null>(5);
  const forecastOptions=props.officialWeather;
  const groupedView=overviewZoom!==null;
  const groupedForecasts=overviewZoom!==null && forecastOptions && forecastOptions.showForecasts!==false
    ? forecastOptions.forecasts?.filter(f=>forecastAvailable(f,forecastOptions.now))??[] : [];
  const groupedForecastIds=groupedForecasts.map(f=>f.id).join('|');

  useEffect(()=>{
    if(!container.current)return;
    const m=L.map(container.current,{zoomControl:false,scrollWheelZoom:true,zoomSnap:.25}).fitBounds(provinceBounds,{padding:[22,26],animate:false});
    map.current=m;
    const reportZoom=()=>{
      const zoom=m.getZoom(),grouped=zoom<individualZoom;
      setOverviewZoom(grouped?zoom:null);
      current.current.onOverviewChange?.(grouped);
    };
    reportZoom();m.on('zoomend',reportZoom);
    const panes:{name:string;z:number;interactive?:boolean}[]=[
      {name:'terrain',z:210,interactive:false},{name:'drainage',z:360,interactive:false},
      {name:'weather',z:230,interactive:false},{name:'provinceOutline',z:235,interactive:false},{name:'basin-snow',z:310},{name:'basin-outline',z:330},
      {name:'railHalo',z:390,interactive:false},{name:'railHit',z:418},{name:'rail',z:420},{name:'structures',z:430},
      {name:'railLabels',z:450,interactive:false},{name:'gaugeMarkers',z:630},
    ];
    for(const pane of panes){const node=m.createPane(pane.name);node.style.zIndex=String(pane.z);if(pane.interactive===false)node.style.pointerEvents='none';}
    L.control.zoom({position:'bottomright'}).addTo(m);
    L.control.scale({position:'bottomright',imperial:false}).addTo(m);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
      attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',maxZoom:19,
      keepBuffer:0,updateWhenIdle:true,
    }).addTo(m);
    groups.current={rail:L.layerGroup().addTo(m),labels:L.layerGroup().addTo(m),gauges:L.layerGroup().addTo(m),basins:L.layerGroup().addTo(m),snow:L.layerGroup().addTo(m),assets:L.layerGroup().addTo(m),regional:L.layerGroup().addTo(m),observations:L.layerGroup().addTo(m)};
    const resize=typeof ResizeObserver==='undefined'?null:new ResizeObserver(()=>m.invalidateSize({pan:false}));
    resize?.observe(container.current);
    m.on('resize',()=>{
      const active=activePopup.current;
      if(!active || !m.hasLayer(active.layer))return;
      const content=active.layer.getContent();
      if(content instanceof HTMLElement){
        fitFeaturePopup(active.layer,content,m);
        updateFeaturePopup(active);
      }
    });
    return ()=>{resize?.disconnect();m.remove();map.current=null;groups.current=null;};
  },[]);

  useEffect(()=>{
    const m=map.current;
    if(!m || !groupedView)return;
    const boundary=L.geoJSON(provinceOutline,{pane:'provinceOutline',interactive:false,
      attribution:'Province boundary · <a href="https://open.canada.ca/data/en/dataset/edf21f3a-33c2-4602-9694-d6e1361692a9">Statistics Canada</a>',
      style:{className:'rwp-province-boundary',color:'#406b71',weight:1.5,opacity:.85,dashArray:'6 4',fill:false},
    }).addTo(m);
    return ()=>{boundary.remove();};
  },[groupedView]);

  useOfficialWeatherLayers(map,props.officialWeather,overviewZoom===null);

  function bindItem(layer:L.Layer,kind:MapFeature,id:string,label:string,showDetails:(position:L.LatLng)=>void,keyboard=true) {
    const open=(position:L.LatLng)=>{
      const m=map.current;
      if (!m) return;
      const facts=featureFacts(kind,id,{lat:position.lat,lon:position.lng},current.current);
      if (!facts) return;
      current.current.onInspectMapItem?.();
      layer.closeTooltip();
      const content=document.createElement('section');
      content.className='rwp-popup-content';content.tabIndex=-1;
      content.setAttribute('role','region');content.setAttribute('aria-label','Map item information');
      const body=document.createElement('div');body.className='rwp-popup-facts';
      body.setAttribute('role','group');body.setAttribute('aria-label','Map readings');
      writeFacts(body,facts);
      const button=document.createElement('button');button.type='button';button.textContent='More details';
      content.append(body,button);
      const popup=L.popup({className:'rwp-feature-popup',closeButton:true});
      fitFeaturePopup(popup,content,m);
      popup.setLatLng(position).setContent(content).openOn(m);
      body.tabIndex=body.scrollHeight>body.clientHeight?0:-1;
      activePopup.current={kind,id,position,layer:popup,facts:body,last:JSON.stringify(facts)};
      button.addEventListener('click',()=>{m.closePopup(popup);showDetails(position);});
      content.addEventListener('keydown',event=>{
        if (event.key==='Escape') {
          event.preventDefault();event.stopPropagation();m.closePopup(popup);
          const target=(layer as L.Marker).getElement?.() as HTMLElement|undefined;
          if(target?.isConnected)target.focus();else m.getContainer().focus();
        }
      });
      content.focus({preventScroll:true});
    };
    const openFromKeyboard=()=>open(kind==='rail' && map.current ? visibleRailPosition(map.current,layer as L.Polyline) : layerPosition(layer));
    layer.on('click',(event:L.LeafletMouseEvent)=>open(event.latlng??layerPosition(layer)));
    if (!keyboard) return;
    const enableKey=()=>accessible(layer as L.Marker|L.Path,label,openFromKeyboard);
    if ((layer as L.Marker).getElement?.()) enableKey();else layer.once('add',enableKey);
  }

  useEffect(()=>{
    const m=map.current,active=activePopup.current;
    if(!active || !m) return;
    if(!m.hasLayer(active.layer)){activePopup.current=null;return;}
    const facts=featureFacts(active.kind,active.id,{lat:active.position.lat,lon:active.position.lng},props);
    if (!facts || props.selection){m.closePopup(active.layer);activePopup.current=null;return;}
    const key=JSON.stringify(facts);
    if (key!==active.last){writeFacts(active.facts,facts);active.last=key;updateFeaturePopup(active);}
  });

  useEffect(()=>{
    const m=map.current;setTerrainError(false);if(!m||!props.showTerrain)return;
    const layer=L.tileLayer.wms(TERRAIN_WMS,{pane:'terrain',layers:TERRAIN_LAYER,styles:'default',format:'image/png',transparent:true,version:'1.1.1',opacity:.7,keepBuffer:0,updateWhenIdle:true,maxNativeZoom:13,attribution:'Elevation © Natural Resources Canada'});
    layer.on('tileerror',()=>setTerrainError(true));layer.addTo(m);
    return()=>{layer.off('tileerror');layer.remove();};
  },[props.showTerrain]);

  useEffect(()=>{
    const m=map.current;setFlowError(false);if(!m||!props.showFlow)return;
    const zoom=()=>setFlowZoomed(m.getZoom()>=FLOW_MIN_ZOOM);zoom();m.on('zoomend',zoom);
    const layer=L.tileLayer.wms(FLOW_WMS,{pane:'drainage',layers:FLOW_LAYERS,styles:'default,default',format:'image/png',transparent:true,version:'1.1.1',opacity:.9,keepBuffer:0,updateWhenIdle:true,minZoom:FLOW_MIN_ZOOM,maxNativeZoom:16,attribution:'National Hydro Network © Natural Resources Canada (static mapping)'});
    layer.on('tileerror',()=>setFlowError(true));layer.addTo(m);
    return()=>{m.off('zoomend',zoom);layer.off('tileerror');layer.remove();};
  },[props.showFlow]);

  useEffect(()=>{
    const m=map.current,group=groups.current?.rail;if(!m||!group)return;
    group.clearLayers();
    // Render each supplied feature independently. No connecting samples or disconnected chains.
    L.geoJSON(props.network.tracks,{pane:'railHalo',interactive:false,style:f=>({color:'#fff',weight:f?.properties.subdivision===props.subdivision?9:5,opacity:.87,lineCap:'round',lineJoin:'round'})}).addTo(group);
    const attachRail=(feature:GeoJSON.Feature,layer:L.Layer,keyboard:boolean)=>{
      const name=String(feature.properties?.subdivision??'Unnamed subdivision'),id=String(feature.properties?.id);
      layer.bindTooltip(textNode(name+' subdivision'),{className:'rwp-map-tooltip',sticky:true});
      bindItem(layer,'rail',id,name+' subdivision',position=>{
        const click=current.current.onTrackClick;
        if(click)click(id,position.lat,position.lng);else current.current.onSubdivision(name);
      },keyboard);
    };
    // A touch can land just beside the visible line. Keep the hit target on the same chain.
    L.geoJSON(props.network.tracks,{pane:'railHit',style:{weight:18,opacity:0},
      onEachFeature:(f,layer)=>attachRail(f,layer,false)}).addTo(group);
    L.geoJSON(props.network.tracks,{
      pane:'rail',style:feature=>{
        const active=feature?.properties.subdivision===props.subdivision;
        const background=!!props.subdivision&&!active;
        return {color:background?'#667876':'#087e8b',weight:active?5.5:background?2.25:3,opacity:background?.72:1,lineCap:'round',lineJoin:'round'};
      },onEachFeature:(f,layer)=>attachRail(f,layer,true),
    }).addTo(group);
  },[props.network,props.subdivision]);

  useEffect(()=>{
    const m=map.current,group=groups.current?.labels;if(!m||!group)return;
    const draw=()=>{
      group.clearLayers();
      if(m.getZoom()<7)return;
      const occupied:{x:number;y:number;w:number;h:number}[]=[];
      const features=[...props.network.tracks.features].sort((a,b)=>b.geometry.coordinates.length-a.geometry.coordinates.length);
      const labelled=new Set<string>();
      features.sort((a,b)=>Number(b.properties.subdivision===props.subdivision)-Number(a.properties.subdivision===props.subdivision));
      for(const feature of features){
        const name=feature.properties.subdivision,active=name===props.subdivision;
        if(labelled.has(name)||(!active&&m.getZoom()<7&&feature.properties.role!=='core'))continue;
        const coordinates=feature.geometry.coordinates,size=m.getSize();
        let coordinate=coordinates[Math.floor(coordinates.length/2)];
        if(!coordinate)continue;
        if(active){
          // The full-chain midpoint can be outside the local phone view. Label a visible rail vertex.
          const preferred=L.point(size.x*.77,size.y*.55),step=Math.max(1,Math.ceil(coordinates.length/140));
          let shortest=Infinity;
          for(let i=0;i<coordinates.length;i+=step){
            const c=coordinates[i],screenPoint=m.latLngToContainerPoint([c[1],c[0]]);
            if(screenPoint.x<55||screenPoint.x>size.x-55||screenPoint.y<65||screenPoint.y>size.y-45)continue;
            const distance=screenPoint.distanceTo(preferred);
            if(distance<shortest){shortest=distance;coordinate=c;}
          }
        }
        const latlng=L.latLng(coordinate[1],coordinate[0]),point=m.latLngToContainerPoint(latlng);
        const box={x:point.x,y:point.y-17,w:name.length*7+36,h:25};
        if(point.x<10||point.y<30||point.x>size.x-10||point.y>size.y-35)continue;
        if(occupied.some(other=>Math.abs(box.x-other.x)<(box.w+other.w)/2&&Math.abs(box.y-other.y)<28))continue;
        occupied.push(box);labelled.add(name);
        const label=textNode(`${name} Sub`,active?'rwp-subdivision-label is-active':'rwp-subdivision-label');
        L.marker(latlng,{pane:'railLabels',interactive:false,keyboard:false,icon:L.divIcon({className:'rwp-label-anchor',html:label,iconSize:[0,0]})}).addTo(group);
      }
    };
    draw();m.on('zoomend moveend',draw);
    return ()=>{m.off('zoomend moveend',draw);group.clearLayers();};
  },[props.network,props.subdivision]);

  useEffect(()=>{
    const group=groups.current?.gauges;if(!group)return;group.clearLayers();
    if(!props.showGauges || overviewZoom!==null)return;
    for(const gauge of props.gauges??[]){
      const selected=props.selection?.kind==='gauge'&&props.selection.id===gauge.station;
      const marker=iconMarker([gauge.lat,gauge.lon],`rwp-gauge-marker${selected?' is-selected':''}`,textNode('G'),'gaugeMarkers',26).addTo(group);
      const label=`Gauge ${gauge.station} · ${gauge.name} · ${gauge.levelM===null?'level unavailable':`${fmt(gauge.levelM,3)} m`} · ${gauge.dischargeM3s===null?'flow unavailable':`${fmt(gauge.dischargeM3s,2)} m³/s`}`;
      marker.bindTooltip(textNode(label),{className:'rwp-map-tooltip',direction:'top',offset:[0,-12]});
      bindItem(marker,'gauge',gauge.station,label,()=>current.current.onGauge?.(gauge.station));
    }
  },[props.gauges,props.showGauges,props.selection,overviewZoom]);

  useEffect(()=>{
    const outline=groups.current?.basins,snow=groups.current?.snow;if(!outline||!snow)return;
    outline.clearLayers();snow.clearLayers();
    if(!props.basins)return;
    const bind=(feature:GeoJSON.Feature,layer:L.Layer,isSnow:boolean)=>{
      const station=String(feature.properties?.StationNum??''),name=String(feature.properties?.NameNom??station);
      const estimate=props.snowpack?.basins.find(b=>b.station===station);
      const details=isSnow?` · ${estimate?.sweMm==null?'SWE unavailable':`${fmt(estimate.sweMm)} mm SWE`} · ${timeLabel(estimate?.time)} CST`:` · Gauge catchment${typeof feature.properties?.Area_km2==='number'?' · '+fmt(feature.properties.Area_km2)+' km²':''}`;
      const label=`${name} · ${station}${details}`;
      layer.bindTooltip(textNode(label),{className:'rwp-map-tooltip',sticky:true});
      if(station)bindItem(layer,isSnow?'snow':'basin',station,label,()=>current.current.onBasin?.(station));
    };
    if(props.showSnowpack)L.geoJSON(props.basins,{
      pane:'basin-snow',style:feature=>{
        const station=String(feature?.properties?.StationNum??''),swe=props.snowpack?.basins.find(b=>b.station===station)?.sweMm;
        const color=swe==null?'#a4adb4':swe<25?'#a7d3e5':swe<75?'#559fca':swe<150?'#326baf':'#564491';
        return {color,weight:0,fillColor:color,fillOpacity:swe===0?0:swe==null?.12:.38};
      },onEachFeature:(feature,layer)=>bind(feature,layer,true),
    }).addTo(snow);
    if(props.showBasins)L.geoJSON(props.basins,{
      pane:'basin-outline',style:feature=>({color:props.selection?.kind==='basin'&&props.selection.id===String(feature?.properties?.StationNum)?'#18649c':'#4a79a0',weight:props.selection?.kind==='basin'&&props.selection.id===String(feature?.properties?.StationNum)?3:1.8,dashArray:'7 5',fill:false}),
      onEachFeature:(feature,layer)=>bind(feature,layer,false),
    }).addTo(outline);
  },[props.basins,props.showBasins,props.showSnowpack,props.snowpack,props.selection]);

  useEffect(()=>{
    const m=map.current,group=groups.current?.assets;if(!m||!group)return;
    const draw=()=>{
      group.clearLayers();const visibility=props.assetVisibility;
      const enabled=(kind:string)=>kind==='milepost'?visibility?.mileposts:kind==='crossing'?visibility?.crossings:kind==='station'?visibility?.stations:kind==='culvert'?visibility?.culverts:props.showAssets;
      const features=props.network.assets.features.filter(f=>enabled(f.properties.kind)&&(!props.subdivision||f.properties.subdivision===props.subdivision));
      L.geoJSON({type:'FeatureCollection',features} as FeatureCollection,{
        pane:'structures',style:{color:'#985a19',weight:5},
        pointToLayer:(feature,latlng)=>feature.properties.kind==='milepost'?iconMarker(latlng,'rwp-milepost-marker',textNode(String(feature.properties.mp)),'structures',24):L.circleMarker(latlng,{pane:'structures',radius:feature.properties.kind==='station'?6:4,color:'#fff',weight:1.5,fillColor:feature.properties.kind==='crossing'?'#654e9e':'#985a19',fillOpacity:1}),
        filter:feature=>feature.properties.kind!=='milepost'||m.getZoom()>=9||props.selection?.id===feature.properties.id,
        onEachFeature:(feature,layer)=>{
          const p=feature.properties,label=`${p.name||p.kind} · ${p.subdivision} · ${p.mp==null?'milepost unconfirmed':`calculated MP ${fmt(p.mp)}`}`;
          layer.bindTooltip(textNode(label),{className:'rwp-map-tooltip'});
          bindItem(layer,'asset',p.id,label,()=>current.current.onAsset?.(p.id));
        },
      }).addTo(group);
    };draw();m.on('zoomend',draw);return()=>{m.off('zoomend',draw);group.clearLayers();};
  },[props.network,props.showAssets,props.assetVisibility,props.subdivision,props.selection]);

  useEffect(()=>{
    const group=groups.current?.regional;if(!group)return;group.clearLayers();
    if(!props.showMajorBasins||!props.majorBasins)return;
    L.geoJSON(props.majorBasins,{pane:'basin-outline',style:{color:'#8e668c',weight:2,dashArray:'3 7',fillOpacity:.025},onEachFeature:(f,layer)=>{
      const label=`${f.properties.name} · regional drainage division`;
      layer.bindTooltip(textNode(label),{className:'rwp-map-tooltip',sticky:true});
      bindItem(layer,'regional',f.properties.id,label,()=>current.current.onBasin?.(f.properties.id));
    }}).addTo(group);
  },[props.majorBasins,props.showMajorBasins]);

  useEffect(()=>{
    const group=groups.current?.observations;if(!group)return;group.clearLayers();if(!props.showObservations || overviewZoom!==null)return;
    for(const station of props.observations??[]){
      const forecast=Boolean(props.temperatureForecasts),value=forecast?temperatureAt(props.temperatureForecasts?.[station.id],props.temperatureAt??props.now):station.temperatureC;
      const time=forecast?props.temperatureAt?.toISOString():station.observedAt;
      const label=`${station.name} · ${forecast?'Forecast':'Observed'} ${value==null?'unavailable':value.toFixed(1)+'°C'} · ${timeLabel(time)} CST`;
      const marker=iconMarker([station.lat,station.lon],'rwp-temperature-marker'+(forecast?' is-forecast':''),textNode('🌡 '+(value==null?'—':value.toFixed(1)+'°C')),'gaugeMarkers',54,28).addTo(group);
      marker.bindTooltip(textNode(label),{className:'rwp-map-tooltip'});
      bindItem(marker,'station',station.id,label,()=>current.current.onObservation?.(station.id));
    }
  },[props.observations,props.showObservations,props.temperatureForecasts,props.temperatureAt?.getTime(),overviewZoom]);

  useEffect(()=>{
    const m=map.current;
    if(!m || overviewZoom===null)return;
    const group=L.layerGroup().addTo(m);
    const sources=[
      ...(props.showObservations?props.observations??[]:[]).map(s=>({location:s,type:'weather station'})),
      ...(props.showGauges?props.gauges??[]:[]).map(g=>({location:g,type:'water gauge'})),
      ...groupedForecasts.map(f=>({location:f,type:'community forecast'})),
    ].filter(({location:p})=>Number.isFinite(p.lat)&&Number.isFinite(p.lon));
    // Group against fixed world pixels so panning never changes a badge's members.
    sources.sort((a,b)=>a.location.lon-b.location.lon || a.location.lat-b.location.lat);
    type Cluster={anchor:L.LatLng;pixel:L.Point;name:string;bounds:L.LatLngBounds;counts:Map<string,number>;total:number};
    const clusters:Cluster[]=[];
    const radius=overviewZoom<=6?92:68;
    for(const {location,type} of sources){
      const anchor=L.latLng(location.lat,location.lon),pixel=m.project(anchor,overviewZoom);
      let cluster=clusters.find(c=>c.pixel.distanceTo(pixel)<radius);
      if(!cluster){
        cluster={anchor,pixel,name:location.name,bounds:L.latLngBounds(anchor,anchor),counts:new Map(),total:0};
        clusters.push(cluster);
      }
      cluster.bounds.extend(anchor);cluster.total++;
      cluster.counts.set(type,(cluster.counts.get(type)??0)+1);
    }
    for(const {anchor,name,bounds,counts,total} of clusters){
      const types=[...counts].map(([type,n])=>n+' '+type+(n===1?'':'s')).join(', ');
      const label='Zoom to '+total+' weather and water '+(total===1?'source':'sources')+' near '+name+' · '+types;
      const marker=L.marker(anchor,{pane:'gaugeMarkers',keyboard:true,
        icon:L.divIcon({className:'rwp-report-group',html:textNode(String(total)),iconSize:[44,44],iconAnchor:[22,48]})}).addTo(group);
      const zoom=()=>{
        const next=Math.max(overviewZoom+1,m.getBoundsZoom(bounds,false,L.point(68,80)));
        m.setView(bounds.getCenter(),Math.min(10,next),{animate:false});
        m.getContainer().focus({preventScroll:true});
      };
      marker.bindTooltip(textNode(label),{direction:'top',offset:[0,-38],className:'rwp-map-tooltip'});
      marker.on('click',zoom);accessible(marker,label,zoom);
    }
    return ()=>{group.remove();};
  },[overviewZoom,props.observations,props.showObservations,props.gauges,props.showGauges,
    forecastOptions?.forecasts,groupedForecastIds]);

  useEffect(()=>{
    const m=map.current;if(!m)return;
    const product=props.weatherLayer,time=props.layerTime;
    const key=`${product?.id??''}:${product?.runTime??''}:${time??''}`;
    const report=(status:WeatherFrameState['status'])=>current.current.onWeatherFrame?.({key,status,displayedTime:displayed.current?.time??null});
    const clear=()=>{displayed.current?.tile.remove();displayed.current=null;};
    if(!product){clear();setWeatherStatus(null);report('idle');return;}
    if(product.status!=='available'||!time||!product.times.includes(time)){
      clear();setWeatherStatus(`${product.label}: imagery unavailable for the selected hour.`);report('unavailable');return;
    }
    if(displayed.current?.product!==product.id+product.runTime)clear();
    // Limit WMS requests to track extents plus 75 km of surrounding weather. Do not cut the Alberta track at a provincial border.
    const coords=props.network.tracks.features.filter(f=>!props.subdivision||f.properties.subdivision===props.subdivision).flatMap(f=>f.geometry.coordinates);
    const extent=L.latLngBounds(coords.map(c=>L.latLng(c[1],c[0])));
    const bounds=extent.isValid()?L.latLngBounds([extent.getSouth()-.68,extent.getWest()-1.15],[extent.getNorth()+.68,extent.getEast()+1.15]):undefined;
    let tile:L.TileLayer.WMS;
    try{
      tile=L.tileLayer.wms(wmsEndpoint(product.sourceUrl),{
        pane:'weather',layers:product.wmsLayer,styles:product.style??'',format:'image/png',transparent:true,version:'1.3.0',
        opacity:0,attribution:'Weather imagery © Environment and Climate Change Canada',keepBuffer:0,updateWhenIdle:true,bounds,maxNativeZoom:8,
        ...{time:time.replace(/\.000Z$/,'Z')},...(product.runTime?{DIM_REFERENCE_TIME:product.runTime.replace(/\.000Z$/,'Z')}:{}),
      });
    }catch{clear();setWeatherStatus(`${product.label}: imagery source unavailable.`);report('error');return;}
    let active=true,failed=false,loaded=false;
    const previous=()=>displayed.current?` Showing previous image: ${new Date(displayed.current.time).toLocaleString('en-CA',{timeZone:'America/Regina'})} CST.`:'';
    const loading=()=>{if(active&&!failed){setWeatherStatus('Loading weather imagery…'+previous());report('loading');}};
    const error=()=>{if(!active)return;failed=true;tile.setOpacity(0);setWeatherStatus('Weather imagery unavailable in this view. Playback paused.'+previous());report('error');};
    const load=()=>{
      if(!active||failed)return;loaded=true;clearTimeout(timeout);
      if(displayed.current?.tile!==tile)clear();
      displayed.current={tile,time,product:product.id+product.runTime};tile.setOpacity(current.current.weatherOpacity??.55);
      setWeatherStatus(null);report('ready');
    };
    const timeout=setTimeout(error,25000);
    loading();tile.on('tileerror',error).on('load',load).on('loading',loading).addTo(m);
    // A pan beyond the corridor has no eligible tiles, so Leaflet will not emit load.
    if(bounds&&!m.getBounds().intersects(bounds)){clearTimeout(timeout);setWeatherStatus('Outside the railway weather coverage. Return to the railway to load imagery.');report('unavailable');}
    return()=>{
      active=false;clearTimeout(timeout);tile.off('tileerror',error).off('load',load).off('loading',loading);
      if(!loaded)tile.remove();
    };
  },[props.weatherLayer,props.layerTime,props.network,props.subdivision,props.weatherRequest]);
  useEffect(()=>{displayed.current?.tile.setOpacity(props.weatherOpacity??.55);},[props.weatherOpacity]);

  useEffect(()=>{
    const m=map.current;if(!m)return;
    const key=`${props.subdivision}:${props.fitRequest}`;
    if(lastFit.current===key)return;
    // Search and rail taps own their point camera, including when they select a new subdivision.
    if(props.selection || props.focusLinkedSelection){lastFit.current=key;return;}
    if(!props.subdivision)m.fitBounds(provinceBounds,{padding:[22,26],animate:false});
    else{
      const collection:FeatureCollection={type:'FeatureCollection',features:props.network.tracks.features.filter(f=>f.properties.subdivision===props.subdivision)};
      const bounds=L.geoJSON(collection).getBounds();
      if(!bounds.isValid())return;
      m.fitBounds(bounds,{padding:[42,48],maxZoom:11,animate:false});
    }
    lastFit.current=key;
  },[props.network,props.subdivision,props.fitRequest,props.focusLinkedSelection,props.selection]);

  useEffect(()=>{
    const m=map.current;if(!m)return;
    const selection=props.selection===undefined?{kind:'track' as const,id:props.selected}:props.selection;
    const key=selection?.kind==='place'?`place:${selection.id}:${selection.lat}:${selection.lon}`:selection?`${selection.kind}:${selection.id}`:'';
    if(!selection){lastSelection.current='';return;}
    if(lastSelection.current===key)return;
    let point:L.LatLng|null=null;
    if(selection.kind==='place')point=L.latLng(selection.lat,selection.lon);
    if(selection.kind==='track'){const sample=props.network.samples.find(s=>s.id===selection.id);if(sample)point=L.latLng(sample.lat,sample.lon);}
    if(selection.kind==='gauge'){const gauge=props.gauges?.find(g=>g.station===selection.id);if(gauge)point=L.latLng(gauge.lat,gauge.lon);}
    if(selection.kind==='basin'){
      const feature=[...(props.basins?.features??[]),...(props.majorBasins?.features??[])].find(f=>String(f.properties?.StationNum??f.properties?.id)===selection.id);
      if(feature){const bounds=L.geoJSON(feature).getBounds();if(bounds.isValid())point=bounds.getCenter();}
    }
    if(selection.kind==='asset'){const asset=props.network.assets.features.find(f=>f.properties.id===selection.id);if(asset){const bounds=L.geoJSON(asset).getBounds();if(bounds.isValid())point=bounds.getCenter();}}
    if(selection.kind==='observation'){const station=props.observations?.find(f=>f.id===selection.id);if(station)point=L.latLng(station.lat,station.lon);}
    if(point){
      lastSelection.current=key;
      if(props.focusLinkedSelection || (props.selection && selection.kind!=='basin' && m.getZoom()<individualZoom))m.setView(point,Math.max(11,m.getZoom()),{animate:false});
      else if(!m.getBounds().pad(-.12).contains(point))m.panTo(point,{animate:false});
    }
  },[props.selection,props.selected,props.network,props.gauges,props.basins,props.majorBasins,props.observations,props.focusLinkedSelection]);

  return <div className="track-map-shell">
    <div ref={container} className="track-map" role="region" aria-label="Interactive railway track and forecast map"/>
    {(terrainError||flowError||(props.showFlow&&!flowZoomed))&&<div className='rwp-terrain-status' role='status'>{terrainError?'Terrain imagery unavailable. ':''}{flowError?'Stream-direction imagery unavailable. ':''}{props.showFlow&&!flowZoomed?'Zoom in to see stream direction.':''}</div>}{weatherStatus&&<div className="rwp-map-status" role="status">{weatherStatus}</div>}
  </div>;
}
