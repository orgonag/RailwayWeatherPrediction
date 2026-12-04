import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Cloud, ClipboardList, Bell, ChevronLeft, ChevronRight, CloudRain, ExternalLink, Layers, List, MapPin, Maximize2, MoreHorizontal, Pause, Play, RefreshCw, Route, Search, Thermometer, X } from 'lucide-react';
import type { Feature, FeatureCollection } from 'geojson';
import { geoJSON } from 'leaflet';
import type { GaugeSnapshot, Network, Observation, TemperatureObservation, Sample, ScenarioInput, ScenarioResult, WeatherSnapshot } from './types';
import type { BasinSnowSnapshot, GaugeHistory, WeatherFrameState, HydrologySnapshot, LayerCatalog, LayerVisibility, PrecipitationMode, Selection, WeatherMode } from './map/contracts';
import { availableLayerTime, productFor, refreshLayerCatalog } from './map/layers';
import { EMPTY_RULES, evaluateThresholds, futureThresholds, readRules, RULE_INFO, type ThresholdAlert, type ThresholdRules } from './map/alerts';
import { forecastFresh, hourDate, HOUR } from './map/weather';
import { nearestLocation, type Location } from './map/locations';
import { useTemperatureOutlooks } from './map/use-temperature-outlooks';
import { refreshTemperatureObservation } from './map/temperature-feed';
import { refreshGaugeObservations } from './map/gauge-feed';
import { refreshBasinSnow } from './map/snow-feed';
import { mergeWeather, newerSnapshot } from './map/feed-state';
import { fmt, timeLabel } from './lib/presentation';
import { summarizeWeather } from './lib/weather';
import { refreshForecast } from './lib/feeds';
import TrackMap from './components/TrackMap';
import { TERRAIN_LEGEND, TERRAIN_WMS, FLOW_WMS } from './map/terrain';
import type {CommunityForecast} from './components/OfficialForecast';
import FeedHealth from './components/FeedHealth';
import {OfficialWarnings,useOfficialWarnings} from './components/OfficialWarnings';
import {activeWarnings} from './map/warnings';
import SelectionDashboard from './components/SelectionDashboard';
import AlertsPanel from './components/AlertsPanel';
import LinearWeather from './components/LinearWeather';
import Analysis from './components/Analysis';
import Observations from './components/Observations';
import AIBrief from './components/AIBrief';
import {SECTION_HASH} from './map/birch-section';
import {ARMLEY_HASH} from './map/armley-route';

import {readMapTarget, rememberSubdivision} from './map/workspace-route';

const comparisonHash = '#compare-crossings';
const base=import.meta.env.BASE_URL;
const repository='https://github.com/orgonag/RailwayWeatherPrediction';
const pilotHash='#birch-reports';
const reportEntryHash='#field-report';
const pilotSelection={kind:'gauge',id:'05MA011'} as const;
type Tool='linear'|'ai'|'scenario'|'reports'|'about'|null;
type Drawer='layers'|'alerts'|null;
async function readData<T,>(file:string,signal?:AbortSignal,cache?:RequestCache):Promise<T>{
 const response=await fetch(base+'data/'+file,{signal,cache});if(!response.ok)throw new Error(file+' could not load');return response.json();
}
function basinName(name:unknown){return typeof name==='string'?name.toLowerCase().replace(/\b\w/g,c=>c.toUpperCase()):'Drainage basin';}
function featureCenter(feature?:Feature):Location|undefined {
 const bounds=feature?.geometry && geoJSON(feature).getBounds();
 if(!bounds?.isValid())return;
 const {lat,lng}=bounds.getCenter();
 return {lat,lon:lng};
}
export default function CorridorMap(){
 const linkedTarget=readMapTarget(window.location.hash);
 const [network,setNetwork]=useState<Network|null>(null),[weather,setWeather]=useState<WeatherSnapshot|null>(null),[gauges,setGauges]=useState<GaugeSnapshot|null>(null);
 const [basins,setBasins]=useState<FeatureCollection|null>(null),[catalog,setCatalog]=useState<LayerCatalog|null>(null),[hydrology,setHydrology]=useState<HydrologySnapshot|null>(null),[snowpack,setSnowpack]=useState<BasinSnowSnapshot|null>(null);
 const [catchments,setCatchments]=useState<FeatureCollection|null>(null);
 const [majorBasins,setMajorBasins]=useState<FeatureCollection|null>(null),[observations,setObservations]=useState<TemperatureObservation[]>([]);
 const [weatherRequest,setWeatherRequest]=useState(0);
 const [temperatureView,setTemperatureView]=useState<'observed'|'forecast'>('observed');
 const [frame,setFrame]=useState<WeatherFrameState|null>(null),[radarIndex,setRadarIndex]=useState<number|null>(null),[rangeHours,setRangeHours]=useState(24);
 const [now,setNow]=useState(()=>new Date()),[offset,setOffset]=useState(0),[playing,setPlaying]=useState(false),[subdivision,setSubdivision]=useState(()=>linkedTarget?.kind==='subdivision'?linkedTarget.id:'');
 const [grouped,setGrouped]=useState(true);
 const [mapSelection,setMapSelection]=useState<Selection>(()=>linkedTarget && linkedTarget.kind!=='subdivision' ? linkedTarget : null),[mode,setMode]=useState<WeatherMode|'radar'>(()=>linkedTarget?.kind==='track'?'precipitation':'temperature'),[precipitationMode,setPrecipitationMode]=useState<PrecipitationMode>('type');
 const [pilotOpen,setPilotOpen]=useState(()=>window.location.hash===pilotHash);
 const selection=pilotOpen?pilotSelection:mapSelection;
 const setSelection=useCallback((next:Selection)=>{
   if(window.location.hash===pilotHash || readMapTarget(window.location.hash)){
     window.history.pushState(null,'','#map');
     setPilotOpen(false);
   }
   setMapSelection(next);
 },[]);
 const [visible,setVisible]=useState<LayerVisibility>({gauges:true,basins:false,snowpack:false,assets:false,mileposts:false,crossings:false,stations:false,culverts:false,majorBasins:false,observations:true,terrain:false,flow:false}),[opacity,setOpacity]=useState(.55),[fit,setFit]=useState(0);
 const [drawer,setDrawer]=useState<Drawer>(null),[tool,setTool]=useState<Tool>(()=>window.location.hash===reportEntryHash?'reports':null),[more,setMore]=useState(false),[search,setSearch]=useState(''),[searchOpen,setSearchOpen]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[loadError,setLoadError]=useState('');
 const [rules,setRules]=useState<ThresholdRules>(()=>{try{return readRules(JSON.parse(localStorage.getItem('rwp-alert-rules-v1')||'null'));}catch{return {...EMPTY_RULES};}});
 const [reports,setReports]=useState<Observation[]>(()=>{try{const v=JSON.parse(localStorage.getItem('rwp-reports-v1')||'[]');return Array.isArray(v)?v.filter(o=>o&&typeof o.id==='string'&&typeof o.text==='string'&&/^https?:\/\//i.test(o.sourceUrl)).slice(0,100):[];}catch{return [];}});
 const [scenario,setScenario]=useState<{input:ScenarioInput;result:ScenarioResult|null}|null>(null);
 const [federalForecasts,setFederalForecasts]=useState<CommunityForecast[]|null>(null);
 const [showForecasts,setShowForecasts]=useState(true),[showWarnings,setShowWarnings]=useState(true);
 useEffect(()=>{
   function syncMapRoute(){
     const hash=window.location.hash;
     const open=hash===pilotHash;
     const target=readMapTarget(hash);
     setPilotOpen(open);
     if(hash!=='' && hash!=='#dashboard' && hash!=='#map' && !open && hash!==reportEntryHash && !target)return;
     setMore(false);setSearchOpen(false);setDrawer(null);
     setTool(hash===reportEntryHash?'reports':null);
     setMapSelection(target && target.kind!=='subdivision' ? target : null);
     if(!target && !open && hash!==reportEntryHash){setSubdivision('');setFit(v=>v+1);}
     if(target?.kind==='subdivision'){setSubdivision(target.id);setFit(v=>v+1);}
     if(target?.kind==='track')setMode('precipitation');
     if(open || target?.kind==='gauge')setVisible(v=>({...v,gauges:true}));
     if(target?.kind==='observation')setVisible(v=>({...v,observations:true}));
   }
   window.addEventListener('hashchange',syncMapRoute);
   window.addEventListener('popstate',syncMapRoute);
   return()=>{window.removeEventListener('hashchange',syncMapRoute);window.removeEventListener('popstate',syncMapRoute);};
 },[]);
 useEffect(()=>{
   if(mapSelection?.kind!=='track')return;
   const sample=network?.samples.find(s=>s.id===mapSelection.id);
   if(sample)setSubdivision(sample.subdivision);
 },[mapSelection?.kind,mapSelection?.id,network]);
 function closeTool(){
   setTool(null);
   if(window.location.hash===reportEntryHash)window.history.replaceState(null,'','#map');
 }
 useEffect(()=>{
   if(!network?.subdivisions.length || !subdivision || network.subdivisions.some(s=>s.id===subdivision))return;
   setSubdivision('');
 },[network,subdivision]);
 const inspectMapItem=useCallback(()=>{
   setSelection(null);setDrawer(null);setSearchOpen(false);setMore(false);setPlaying(false);
 },[setSelection]);
 const attemptedRoute=useRef('');
 const officialWarnings=useOfficialWarnings();
 const officialAlertCount=officialWarnings.snapshot?activeWarnings(officialWarnings.snapshot,new Date()).length:0;
 const onScenario=useCallback((input:ScenarioInput,result:ScenarioResult|null)=>setScenario({input,result}),[]);
 useEffect(()=>{
   const abort=new AbortController();let active=true;
   readData<Network>('network.json',abort.signal).then(value=>{if(active)setNetwork(value);}).catch(e=>{if(active)setLoadError(e.message);});
   void Promise.allSettled([
     readData<FeatureCollection>('gauge-catchments.geojson',abort.signal).then(value=>{if(value.type!=='FeatureCollection'||!Array.isArray(value.features))throw Error('Invalid catchment dataset');if(active)setCatchments(value);}).catch(()=>{if(active)setError('Some catchments could not load. Reload the page to try again.');}),
     readData<FeatureCollection>('basins.geojson',abort.signal).then(value=>{if(active)setBasins(value);}),
     readData<LayerCatalog>('map-layers.json',abort.signal).then(value=>{if(active)setCatalog(previous=>newerSnapshot(previous,value));}),
     readData<BasinSnowSnapshot>('basin-snow.json',abort.signal).then(value=>{if(active)setSnowpack(previous=>newerSnapshot(previous,value));})
   ]);
   const timer=setInterval(()=>setNow(new Date()),60000);
   return()=>{active=false;abort.abort();clearInterval(timer);};
 },[]);
 // Open shift dashboards pick up new published feeds without reloading the rail geometry.
 useEffect(()=>{
   const abort=new AbortController();
   let lastCheck=-Infinity,checking=false;
   const interval=15*60_000;
   async function update(){
     if(document.visibilityState==='hidden'||checking||Date.now()-lastCheck<interval)return;
     checking=true;lastCheck=Date.now();
     const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(30_000)]);
     await Promise.allSettled([
       readData<WeatherSnapshot>('weather.json',signal,'no-cache').then(v=>{
         if(!signal.aborted&&v.points)setWeather(previous=>mergeWeather(previous,v));
       }),
       readData<GaugeSnapshot>('gauges.json',signal,'no-cache').then(v=>{
         if(!signal.aborted&&Array.isArray(v.gauges))setGauges(previous=>newerSnapshot(previous,v));
       }),
       readData<{stations:TemperatureObservation[]}>('temperature-observations.json',signal,'no-cache').then(v=>{
         if(signal.aborted||!Array.isArray(v.stations))return;
         setObservations(previous=>{
           const byId=new Map(previous.map(station=>[station.id,station]));
           return v.stations.map(station=>{
             const local=byId.get(station.id);
             return local?.observedAt && (!station.observedAt || Date.parse(local.observedAt)>Date.parse(station.observedAt)) ? local : station;
           });
         });
       }),
       readData<{forecasts:CommunityForecast[]}>('official-forecasts.json',signal,'no-cache').then(v=>{
         if(!signal.aborted&&Array.isArray(v.forecasts))setFederalForecasts(v.forecasts);
       })
     ]);
     checking=false;
   }
   void update();
   const timer=window.setInterval(update,interval);
   document.addEventListener('visibilitychange',update);
   return ()=>{abort.abort();window.clearInterval(timer);document.removeEventListener('visibilitychange',update);};
 },[]);
 useEffect(()=>{
   // Public metadata refreshes independently of the cached map/data download.
   const abort=new AbortController();
   refreshLayerCatalog(abort.signal).then(next=>{
     if(Object.values(next.products).some(p=>p.status==='available'))setCatalog(previous=>newerSnapshot(previous,next));
   }).catch(()=>{});return()=>abort.abort();
 },[]);
 useEffect(()=>{try{localStorage.setItem('rwp-alert-rules-v1',JSON.stringify(rules));}catch{setError('Alert settings could not be saved in this browser.');}},[rules]);
 useEffect(()=>{try{localStorage.setItem('rwp-reports-v1',JSON.stringify(reports));}catch{setError('Reports could not be saved. Export them before closing.');}},[reports]);
 useEffect(()=>{
   if(selection?.kind!=='gauge')return;
   const station=gauges?.gauges.find(g=>g.station===selection.id);if(!station)return;
   const abort=new AbortController();
   const update=(gauge:GaugeHistory)=>setHydrology(previous=>({fetchedAt:new Date().toISOString(),errors:previous?.errors??[],gauges:[...(previous?.gauges.filter(g=>g.station!==gauge.station)??[]),gauge]}));
   async function load(){
     let gauge:GaugeHistory|undefined;
     if(station!.historyPath)gauge=await readData<GaugeHistory>(station!.historyPath.replace(/^data\//,''),abort.signal);
     else gauge=(await readData<HydrologySnapshot>('hydrology.json',abort.signal)).gauges.find(g=>g.station===station!.station);
     if(!gauge||abort.signal.aborted)return;update(gauge);
     if(station!.realtimeProvider==='ECCC'||(!station!.provider)){
       const next=await refreshGaugeObservations(gauge,abort.signal);if(!abort.signal.aborted)update(next);
     }
   }
   void load().catch(()=>{if(!abort.signal.aborted)setError('Gauge update unavailable. Showing saved readings.');});
   return()=>abort.abort();
 },[selection?.kind,selection?.id,gauges]);
 useEffect(()=>{
   if(!visible.majorBasins||majorBasins)return;const abort=new AbortController();
   void readData<FeatureCollection>('major-basins.geojson',abort.signal).then(setMajorBasins).catch(e=>{if(!abort.signal.aborted)setError('Regional basin layer could not load: '+e.message);});
   return()=>abort.abort();
 },[visible.majorBasins,majorBasins]);
 useEffect(()=>{
   if(selection?.kind!=='observation')return;
   const station=observations.find(s=>s.id===selection.id);if(!station)return;const abort=new AbortController();
   refreshTemperatureObservation(station,abort.signal).then(next=>{if(!abort.signal.aborted)setObservations(previous=>previous.map(s=>s.id===next.id?next:s));}).catch(()=>{if(!abort.signal.aborted)setError('Station update unavailable. Showing the saved reading.');});
   return()=>abort.abort();
 },[selection?.kind,selection?.id,Boolean(observations.length)]);
 const mapBasins=catchments??basins;
 const missingCatchments=gauges?.gauges.filter(g=>!mapBasins?.features.some(f=>f.properties?.StationNum===g.station))??[];
 const latestSnowTime=catalog?.products.snowpack?.times.at(-1);
 useEffect(()=>{
   const product=catalog?.products.snowpack;
   if((!visible.snowpack&&selection?.kind!=='basin')||!basins?.features.length||!product||product.status!=='available')return;
   if(snowpack?.basins.length&&snowpack.basins.every(b=>b.time&&Date.parse(b.time)===Date.parse(latestSnowTime??'')))return;
   const abort=new AbortController();
   refreshBasinSnow(basins,product,abort.signal).then(next=>{if(!abort.signal.aborted)setSnowpack(next);}).catch(()=>{if(!abort.signal.aborted)setError('Snowpack update unavailable. Showing saved analysis.');});
   return()=>abort.abort();
 },[visible.snowpack,selection?.kind,basins,latestSnowTime]);
 useEffect(()=>{
   function closeMenus(event:PointerEvent){
     const node=event.target;
     if(!(node instanceof Element))return;
     if(!node.closest('.more-menu-wrap'))setMore(false);
     if(!node.closest('.location-search'))setSearchOpen(false);
   }
   document.addEventListener('pointerdown',closeMenus);
   function escape(event:KeyboardEvent){if(event.key==='Escape'){setDrawer(null);closeTool();setMore(false);setSearchOpen(false);setPlaying(false);}}
   window.addEventListener('keydown',escape);return()=>{window.removeEventListener('keydown',escape);document.removeEventListener('pointerdown',closeMenus);};
 },[]);
 const anchor=useMemo(()=>hourDate(now),[Math.floor(now.getTime()/HOUR)]);
 const selectedAt=useMemo(()=>new Date(anchor.getTime()+offset*HOUR),[anchor,offset]);
 const samples=useMemo(()=>network?.samples.filter(s=>!subdivision||s.subdivision===subdivision)??[],[network,subdivision]);
 const selectedSample=selection?.kind==='track'?network?.samples.find(s=>s.id===selection.id):undefined;
 const selectedPoint=selectedSample?weather?.points[selectedSample.id]:undefined;
 const observationMode=mode==='temperature'&&temperatureView==='observed';
 const forecastTemperatures=mode==='precipitation'||mode==='wind'||(mode==='temperature'&&temperatureView==='forecast');
 const outlookIds=forecastTemperatures?observations.map(s=>s.id).join(','):selection?.kind==='observation'?selection.id:'';
 const {forecasts:temperatureForecasts,loading:outlookLoading,error:outlookError,retry:refreshOutlook}=useTemperatureOutlooks(observations,outlookIds);
 const maxOffset=mode==='temperature'?168:72;
 const product=mode==='temperature'?null:mode==='radar'?catalog?.products.radar??null:productFor(catalog,mode,precipitationMode);
 const radarTimes=(product?.times??[]).filter(time=>Date.parse(time)>=now.getTime()-2*HOUR),radarPosition=radarIndex===null?Math.max(0,radarTimes.length-1):Math.min(radarIndex,Math.max(0,radarTimes.length-1));
 const periodMode=mode==='precipitation'&&precipitationMode==='accumulation';
 const layerTime=mode==='radar'?radarTimes[radarPosition]??null:availableLayerTime(product,selectedAt);
 const requiresFrame=mode==='radar'||mode==='wind'||(mode==='precipitation'&&!periodMode);
 const forecastAt=requiresFrame&&mode!=='radar'&&frame?.displayedTime?new Date(frame.displayedTime):selectedAt;
 const selectedSummary={...summarizeWeather(selectedPoint,forecastAt),stale:!forecastFresh(selectedPoint,now)};
 const activeRules=RULE_INFO.filter(rule=>rules[rule.key]!==null).length;
 const currentChecks=useMemo(()=>evaluateThresholds(samples,weather,rules,forecastAt,now),[samples,weather,rules,forecastAt.getTime(),now.getTime()]);
 const selectedChecks=useMemo(()=>evaluateThresholds(selectedSample?[selectedSample]:[],weather,rules,forecastAt,now),[selectedSample,weather,rules,forecastAt,now]);
 const alertSampleIds=useMemo(()=>currentChecks.alerts.map(alert=>alert.sampleId),[currentChecks]);
 const future=useMemo(()=>futureThresholds(samples,weather,rules,now),[samples,weather,rules,now.getTime()]);
 const frameKey=`${product?.id??''}:${product?.runTime??''}:${layerTime??''}`;
 const onWeatherFrame=useCallback((next:WeatherFrameState)=>{setFrame(next);if(next.status==='error'||next.status==='unavailable')setPlaying(false);},[]);
 useEffect(()=>{
   if(!playing||observationMode)return;
   if(requiresFrame&&(frame?.key!==frameKey||frame.status!=='ready'))return;
   const timer=setTimeout(()=>{
     if(mode==='radar'){if(radarPosition>=radarTimes.length-1)setPlaying(false);else setRadarIndex(radarPosition+1);}
     else if(offset>=maxOffset)setPlaying(false);else setOffset(Math.min(maxOffset,offset+3));
   },1500);return()=>clearTimeout(timer);
 },[playing,frame,frameKey,mode,periodMode,offset,radarPosition,radarTimes.length,requiresFrame,maxOffset,observationMode]);
 const chooseAsset=(id:string)=>{const asset=network?.assets.features.find(f=>f.properties.id===id);if(asset){setSubdivision(asset.properties.subdivision);const kind=asset.properties.kind,key=kind==='milepost'?'mileposts':kind==='crossing'?'crossings':kind==='station'?'stations':kind==='culvert'?'culverts':'assets';setVisible(p=>({...p,[key]:true}));}setSelection({kind:'asset',id});setSearchOpen(false);setSearch('');setDrawer(null);};
 const chooseObservation=(id:string)=>{setSelection({kind:'observation',id});setSearchOpen(false);setSearch('');setDrawer(null);setVisible(p=>({...p,observations:true}));};
 const openOutlook=()=>{
   let location:Location|undefined;
   if(selection?.kind==='place')location=selection;
   if(selection?.kind==='track')location=selectedSample;
   if(selection?.kind==='asset')location=featureCenter(network?.assets.features.find(f=>f.properties.id===selection.id));
   if(selection?.kind==='gauge'||selection?.kind==='basin'){
     location=gauges?.gauges.find(g=>g.station===selection.id)??hydrology?.gauges.find(g=>g.station===selection.id);
     if(!location&&selection.kind==='basin')location=featureCenter(mapBasins?.features.find(f=>f.properties?.StationNum===selection.id)
       ??majorBasins?.features.find(f=>f.properties?.id===selection.id));
   }
   const nearest=location&&nearestLocation(location,observations,75);
   if(nearest)chooseObservation(nearest.item.id);
   else setVisible(p=>({...p,observations:true}));
   setMode('temperature');setTemperatureView('forecast');setPlaying(false);
 };
 const chooseOutlookTime=(date:Date)=>{setMode('temperature');setTemperatureView('forecast');setOffset(Math.max(0,Math.min(168,Math.round((date.getTime()-anchor.getTime())/HOUR))));setPlaying(false);};
 const localInput=(date:Date)=>new Date(date.getTime()-6*HOUR).toISOString().slice(0,16);
 const periodEnd=new Date(selectedAt.getTime()+rangeHours*HOUR);

 const choosePlace=(id:string,lat:number,lon:number)=>{
   const rail=network?.tracks.features.find(f=>f.properties.id===id);
   if(!rail)return;
   setSubdivision(rail.properties.subdivision);
   setSelection({kind:'place',id,lat,lon,subdivision:rail.properties.subdivision});
   setSearchOpen(false);setSearch('');setDrawer(null);
 };
 const chooseSample=useCallback((sample:Sample)=>{setMode('precipitation');setSelection({kind:'track',id:sample.id});setSubdivision(sample.subdivision);setSearchOpen(false);setSearch('');setTool(null);setDrawer(null);},[]);
 const chooseGauge=(station:string)=>{setSelection({kind:'gauge',id:station});setSearchOpen(false);setSearch('');setDrawer(null);setTool(null);setVisible(p=>({...p,gauges:true}));};
 const chooseBasin=(station:string)=>{setSelection({kind:'basin',id:station});setSearchOpen(false);setSearch('');setDrawer(null);setVisible(p=>({...p,...(majorBasins?.features.some(f=>f.properties?.id===station)?{majorBasins:true}:{basins:true})}));};
 const changeOffset=(value:number)=>{setOffset(value);if(value>0&&mode==='radar'){setMode('precipitation');setPrecipitationMode('rate');}};
 const chooseAlert=(alert:ThresholdAlert)=>{const sample=network?.samples.find(s=>s.id===alert.sampleId);if(sample){chooseSample(sample);changeOffset(Math.max(0,Math.min(72,Math.round((Date.parse(alert.from)-anchor.getTime())/HOUR))));setPlaying(false);}};
 const refresh=useCallback(async()=>{
   if(!network||busy)return;refreshOutlook();if(mode==='temperature'&&!observationMode){setNow(new Date());return;}setBusy(true);setError('');
   try{
     if(observationMode){
       let failures=0;
       for(let i=0;i<observations.length;i+=4){
         const results=await Promise.allSettled(observations.slice(i,i+4).map(s=>refreshTemperatureObservation(s)));
         const updated=results.flatMap(r=>r.status==='fulfilled'?[r.value]:[]);failures+=results.filter(r=>r.status==='rejected').length;
         setObservations(previous=>previous.map(s=>updated.find(n=>n.id===s.id)??s));
       }
       if(failures)setError(`${failures} station refreshes unavailable; their dated readings are retained.`);
       setNow(new Date());return;
     }
     const selected=network.samples.filter(s=>!subdivision||s.subdivision===subdivision);
     for(let i=0;i<selected.length;i+=15){const next=await refreshForecast(selected.slice(i,i+15));setWeather(previous=>mergeWeather(previous,next));}
     const next=await refreshLayerCatalog();if(Object.values(next.products).some(p=>p.status==='available'))setCatalog(previous=>newerSnapshot(previous,next));
     if(selection?.kind==='gauge'){
       const gauge=hydrology?.gauges.find(g=>g.station===selection.id);
       if(gauge&&gauge.provider!=='WSA'){const updated=await refreshGaugeObservations(gauge);setHydrology(previous=>previous?{...previous,gauges:previous.gauges.map(g=>g.station===updated.station?updated:g)}:previous);}
     }
     if((visible.snowpack||selection?.kind==='basin')&&basins&&next.products.snowpack?.status==='available')setSnowpack(await refreshBasinSnow(basins,next.products.snowpack));
     setNow(new Date());
   }catch{setError('Weather update unavailable. Try Refresh.');}finally{setBusy(false);}
 },[network,subdivision,busy,selection,hydrology,basins,visible.snowpack,observationMode,observations,mode,refreshOutlook]);
 useEffect(()=>{
   if(mode==='temperature'||!network||!subdivision||busy)return;const point=weather?.points[network.samples.find(s=>s.subdivision===subdivision)?.id??''];
   if(point&&Date.now()-Date.parse(point.fetchedAt)<3*HOUR)return;
   const attempt=subdivision+':'+(point?.fetchedAt??'missing');if(attemptedRoute.current===attempt)return;attemptedRoute.current=attempt;
   void refresh();
   // Selection of a different route triggers at most one automatic refresh.
 },[network,subdivision,busy,weather?.fetchedAt,mode]);
 function chooseSubdivision(id:string){
   setSelection(null);setSubdivision(id);if(id)rememberSubdivision(id);
   setFit(v=>v+1);setSearch('');setSearchOpen(false);setDrawer(null);setMore(false);
 }
 function toggleDrawer(next:Exclude<Drawer,null>){
   setDrawer(previous=>previous===next?null:next);setMore(false);setSearchOpen(false);
 }
 function layerToggle(key:keyof LayerVisibility,title:string,description:string,icon:string){
   return <label className="layer-toggle" key={key}><span className={'layer-symbol '+icon}/><span><strong>{title}</strong><small>{description}</small></span><input type="checkbox" checked={Boolean(visible[key])} onChange={e=>setVisible(previous=>({...previous,[key]:e.target.checked}))}/></label>;
 }
 const searchItems=useMemo(()=>{
   const needle=search.trim().toLowerCase(),matches=(name:string)=>!needle||name.toLowerCase().includes(needle);
   if(!needle)return [];
   const comparison=/compar|side.by.side|first flag|added warning|inspect|patrol|section watch|drainage (?:watch|area)/i.test(needle);
   const studyTerms=['replay','study','studies','archive','historical','washout','case','2026'];
   const words=needle.split(/\s+/);
   const matchesStudy=(keywords:string)=>words.every(word=>keywords.includes(word)||studyTerms.includes(word));
   const studies=[
     ...(comparison
       ? [{key:'crossing-comparison',title:'Section inspection watches',subtitle:'Birch Creek and Armley · Water advisories, local reports and gauges',select:()=>{window.location.hash=comparisonHash;}}] : []),
     ...(matchesStudy('armley tisdale carrot river highway 335 bridges drainage april 28–may 7 flood')
       ? [{key:'section-armley',title:'Armley bridge replay',subtitle:'Carrot River drainage · April 28–May 7, 2026',select:()=>{window.location.hash=ARMLEY_HASH;}}] : []),
     ...(matchesStudy('birch creek at elfros wynyard drainage map track section miles 99–100 april 15–21 week flood')
       ? [{key:'section-birch',title:'Birch Creek track section',subtitle:'Drainage map · April 15–21 study and April 21 replay',select:()=>{window.location.hash=SECTION_HASH;}}] : []),
   ];
   const locations=[
     ...(network?.subdivisions.filter(s=>matches(s.name)||matches(s.name+' subdivision')).map(s=>({key:'sub'+s.id,title:s.name+' subdivision',subtitle:s.extent,select:()=>chooseSubdivision(s.id)}))??[]),
     ...observations.filter(g=>matches(g.name)).map(g=>({key:'o'+g.id,title:g.name,subtitle:'Observed temperature · '+g.provider,select:()=>chooseObservation(g.id)})),
     ...(gauges?.gauges.filter(g=>matches(g.name+' '+g.station)).map(g=>({key:'g'+g.station,title:g.name,subtitle:'Stream gauge · '+g.station,select:()=>chooseGauge(g.station)}))??[]),
     ...(network?.assets.features.filter(f=>matches((f.properties.name??f.properties.kind)+' '+f.properties.subdivision+' '+f.properties.mp)).map(f=>({key:'a'+f.properties.id,title:(f.properties.name??f.properties.kind)+' · '+f.properties.subdivision,subtitle:f.properties.mp===null?'Mileage unavailable':'Calculated MP '+fmt(f.properties.mp),select:()=>chooseAsset(f.properties.id)}))??[]),
     ...(majorBasins?.features.filter(f=>matches(String(f.properties?.name))).map(f=>({key:'r'+f.properties?.id,title:String(f.properties?.name),subtitle:'Regional drainage division',select:()=>chooseBasin(String(f.properties?.id))}))??[]),
     ...(mapBasins?.features.filter(f=>matches(String(f.properties?.NameNom))).map(f=>({key:'b'+f.properties?.StationNum,title:basinName(f.properties?.NameNom),subtitle:'Gauge catchment',select:()=>chooseBasin(String(f.properties?.StationNum))}))??[])
   ].slice(0,30-studies.length);
   const studySearch=comparison||words.some(word=>studyTerms.includes(word));
   return studySearch?[...studies,...locations]:[...locations,...studies];
 },[network,gauges,mapBasins,majorBasins,observations,search]);
 const context:Record<string,unknown>={
   generatedAt:now.toISOString(),selectedForecastTime:forecastAt.toISOString(),
   scope:network?.subdivisions.find(s=>s.id===subdivision)??{name:'North line and connected branches'},railSource:network?.metadata,
   selectedSample,routeForecasts:samples.map(sample=>({sample,forecast:weather?.points[sample.id]??null})),
   forecastTimezone:'UTC',displayTimezone:'America/Regina',forecastIssueTime:null,
   forecastUnits:{temperature_2m:'C',precipitation:'mm water equivalent',rain:'mm',showers:'mm',snow_depth:'m',snowfall:'cm',wind_speed_10m:'km/h',wind_gusts_10m:'km/h'},
   forecastSemantics:'Hourly accumulations and gust maxima refer to the preceding hour; temperature/depth instantaneous. Source acquisition is not forecast issue time.',
   pointForecastSource:'https://open-meteo.com/en/docs',pointForecastFetchedAt:selectedPoint?.fetchedAt??null,
   next24h:selectedSummary,gauges:gauges?.gauges??[],gaugeSnapshotFetchedAt:gauges?.fetchedAt??null,
   basinReferences:basins?.features.map(f=>({properties:f.properties}))??[],basinSnow:snowpack,
   seasonalBaselines:null,statisticalAssessment:null,thresholdRules:rules,forecastThresholdAlerts:currentChecks.alerts,manualScenario:scenario,observations:reports,
   gaps:['Gross gauge basins are not individual crossing catchments or proof of flow connection.','Historical gauge comparisons require compatible datum and calendar-year coverage.','No trained failure model or routed hydrograph. The Birch public-report pilot runs independently of this briefing.','Point forecasts and gridded ECCC map products have different model/grid support.','Seasonal snowpack baseline unavailable.']
 };
 const metric=mode==='temperature'?'temperature':mode==='wind'?'wind':'rain';
 const currentLabel=mode==='temperature'?(observationMode?'Observed temperatures':'Forecast temperatures'):mode==='wind'?'Forecast wind gusts':mode==='radar'?'Recent radar':precipitationMode==='type'?'Precipitation type':precipitationMode==='rate'?'Precipitation intensity':'Precipitation over selected period';
 return <div className={'rwp-app'+(selection?' has-selection':'')}>
  <header className="map-topbar operator-bar">
   <a className="operator-brand" href="#dashboard" onClick={e=>{e.preventDefault();chooseSubdivision('');}} aria-label="Railway Weather home"><span><Route size={21}/></span>Railway Weather</a>
   <div className="location-search"><Search size={17} aria-hidden="true"/><input type="search" aria-label="Find a location" placeholder="Find a location" value={search}
     onFocus={()=>{setSearchOpen(true);setMore(false);}} onChange={e=>{setSearch(e.target.value);setSearchOpen(true);}}
     onKeyDown={e=>{if(e.key==='Enter'&&search.trim()&&searchItems[0])searchItems[0].select();}}/>
    {searchOpen&&search.trim()&&<div className="search-results"><div className="search-result-heading">Locations <button onClick={()=>setSearchOpen(false)} aria-label="Close location search"><X size={15}/></button></div>
      {searchItems.length?searchItems.map(item=><button key={item.key} onClick={item.select}><MapPin size={16}/><span><strong>{item.title}</strong><small>{item.subtitle}</small></span></button>):<p>No matching location. Try a subdivision name or milepost.</p>}</div>}
   </div>
   <label className="subdivision-select"><Route size={16} aria-hidden="true"/><select aria-label="Subdivision" value={subdivision} onChange={e=>chooseSubdivision(e.target.value)}><option value="">Saskatchewan</option>{network?.subdivisions.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
   <div className="header-actions">
    <button className={'tool-button'+(drawer==='layers'?' active':'')} onClick={()=>toggleDrawer('layers')} aria-label="Map layers" aria-expanded={drawer==='layers'}><Layers size={18}/><span>Layers</span></button>
    <button className={'tool-button'+(drawer==='alerts'?' active':'')} onClick={()=>toggleDrawer('alerts')} aria-expanded={drawer==='alerts'} aria-label="Alerts"><Bell size={18}/><span>Alerts</span>{(officialAlertCount>0||currentChecks.alerts.length>0)&&<i className="operator-alert-dot" aria-label="Active alerts"/>}</button>
    <div className="more-menu-wrap">
     <button className="tool-button" aria-label="More tools" aria-expanded={more} onClick={()=>{setMore(!more);setDrawer(null);setSearchOpen(false);}}><MoreHorizontal size={20}/><span className="operator-more-label">More</span></button>
     {more&&<nav className="more-menu" aria-label="More tools">
       <a href="#daily-summary"><ClipboardList size={16}/>Weather summary</a>
       <button onClick={()=>{setMore(false);openOutlook();}}><Thermometer size={16}/>Temperature outlook</button>
       <button onClick={()=>{setTool('linear');setMore(false);}}><List size={16}/>Along the line</button>
       <button onClick={()=>{setMore(false);void refresh();}} disabled={busy}><RefreshCw size={16}/>Refresh weather</button>
       <button onClick={()=>chooseSubdivision('')}><Maximize2 size={16}/>Saskatchewan overview</button>
       <a className="menu-divider" href="#washout-studies"><BookOpen size={16}/>Washout studies</a>
       <details className="other-tools"><summary>Additional tools</summary>
        <button onClick={()=>{setTool('reports');setMore(false);}}>Field reports</button>
        <button onClick={()=>{setTool('scenario');setMore(false);}}>Water scenario</button>
        <button onClick={()=>{setTool('ai');setMore(false);}}>AI briefing</button>
        <button onClick={()=>{setTool('about');setMore(false);}}>Sources &amp; feed status</button>
       </details>
     </nav>}
    </div>
   </div>
  </header>
  <main className='map-workspace-main' aria-label='Railway weather and water map'><h1 className='map-sr-only'>Railway weather and water map</h1>
   {network?<div className='map-canvas'><TrackMap onOverviewChange={setGrouped} onInspectMapItem={inspectMapItem} officialWeather={{forecasts:federalForecasts,warnings:officialWarnings.snapshot,warningCheckFailed:officialWarnings.failed,showForecasts,showWarnings,now:new Date(),onInspectMapItem:inspectMapItem}} focusLinkedSelection={!!linkedTarget && linkedTarget.kind!=='subdivision'} network={network} weather={weather} subdivision={subdivision} selected={selectedSample?.id??''} metric={metric} offset={offset} now={anchor} basins={mapBasins} showBasins={visible.basins} showTerrain={visible.terrain} showFlow={visible.flow} showAssets={visible.assets} onSelect={chooseSample} onTrackClick={choosePlace} onSubdivision={name=>{setSubdivision(name);rememberSubdivision(name);setSelection(null);}} fitRequest={fit} selection={selection} gauges={gauges?.gauges??[]} showGauges={visible.gauges} snowpack={snowpack} showSnowpack={visible.snowpack} weatherLayer={mode==='none'||observationMode||periodMode?null:product} onWeatherFrame={onWeatherFrame} weatherRequest={weatherRequest} precipitationHours={periodMode?rangeHours:undefined} assetVisibility={visible} onAsset={chooseAsset} majorBasins={majorBasins} showMajorBasins={visible.majorBasins} observations={observations} showObservations={visible.observations} temperatureForecasts={forecastTemperatures?temperatureForecasts:undefined} temperatureAt={forecastAt} onObservation={chooseObservation} layerTime={layerTime} weatherOpacity={opacity} onGauge={chooseGauge} onBasin={chooseBasin} alertSampleIds={alertSampleIds}/></div>:<div className='map-loading' role='status'><Route size={32}/><strong>{loadError||'Loading the railway…'}</strong>{loadError&&<button onClick={()=>location.reload()}>Retry</button>}</div>}
   {(!grouped||subdivision)&&!drawer&&!selection&&<div className="map-quick-actions operator-map-actions"><button aria-label="Show Saskatchewan overview" title="Show Saskatchewan overview" onClick={()=>chooseSubdivision('')}><Maximize2 size={16}/><span>Province view</span></button></div>}
   {selection&&network&&<aside className='selection-panel' aria-label='Selected location dashboard'><SelectionDashboard key={selection.kind+':'+selection.id+(pilotOpen?pilotHash:'')} selection={selection} initiallyExpanded reportsFirst={pilotOpen} federalForecasts={federalForecasts??[]} warnings={officialWarnings.snapshot} warningFailed={officialWarnings.failed} pilotBasins={basins} network={network} weather={weather} basins={mapBasins} majorBasins={majorBasins} observations={observations} temperatureForecasts={temperatureForecasts} onObservation={chooseObservation} onForecastTime={chooseOutlookTime} outlookLoading={outlookLoading} forecastView={forecastTemperatures} rangeHours={periodMode?rangeHours:undefined} gauges={gauges?.gauges??[]} hydrology={hydrology} snowpack={snowpack} selectedAt={forecastAt} now={now} alerts={currentChecks.alerts.filter(a=>selection.kind==='track'&&a.sampleId===selection.id)} activeRuleCount={activeRules} incompleteRuleCount={selectedChecks.unavailable} onClose={()=>setSelection(null)} onGauge={chooseGauge} onBasin={chooseBasin} onSample={chooseSample} onAlerts={()=>setDrawer('alerts')}/></aside>}
   {drawer&&<aside className='map-drawer' aria-label={drawer==='layers'?'Map layers':'Weather alerts'}><div className='drawer-heading'><h2>{drawer==='layers'?'Map layers':'Alerts'}</h2><button aria-label='Close panel' onClick={()=>setDrawer(null)}><X size={20}/></button></div>
    {drawer==='layers'?<div className='layer-panel-content'><h3 className="operator-panel-label">Weather overlay</h3>
   <div className='operator-weather-controls'><label><CloudRain size={17}/><select aria-label='Weather layer' value={mode} onChange={e=>{setPlaying(false);setMode(e.target.value as WeatherMode|'radar');if(e.target.value!=='temperature')setOffset(v=>Math.min(v,72));if(e.target.value==='temperature')setVisible(p=>({...p,observations:true}));if(e.target.value==='radar'){setOffset(0);setPlaying(false);}}}><option value='precipitation'>Precipitation</option><option value='temperature'>Temperature</option><option value='wind'>Forecast wind gusts</option><option value='radar'>Recent radar</option><option value='none'>No weather overlay</option></select></label>
    {mode==='temperature'&&<div className='weather-submodes' role='group' aria-label='Temperature display'>{(['observed','forecast'] as const).map(value=><button key={value} aria-pressed={temperatureView===value} className={temperatureView===value?'active':''} onClick={()=>{setTemperatureView(value);setPlaying(false);}}>{value==='observed'?'Observed':'Forecast'}</button>)}</div>}
    {mode==='precipitation'&&<div className='weather-submodes' role='group' aria-label='Precipitation display'>{([['type','Type'],['rate','Rate'],['accumulation','Period']] as const).map(([value,text])=><button key={value} aria-pressed={precipitationMode===value} className={precipitationMode===value?'active':''} onClick={()=>setPrecipitationMode(value)}>{text}</button>)}</div>}
   </div>
   {periodMode&&<div className='operator-period period-picker'><strong>Water equivalent · mm · CST</strong><label>From<input type='datetime-local' aria-label='Precipitation period start' step='3600' value={localInput(selectedAt)} min={localInput(anchor)} max={localInput(new Date(anchor.getTime()+72*HOUR))} onChange={e=>{const next=Math.round((Date.parse(e.target.value+'-06:00')-anchor.getTime())/HOUR);if(Number.isFinite(next)&&next>=0&&next<=72){setOffset(next);setPlaying(false);}}}/></label><label>To<input type='datetime-local' aria-label='Precipitation period end' step='3600' value={localInput(periodEnd)} min={localInput(new Date(selectedAt.getTime()+HOUR))} max={localInput(new Date(anchor.getTime()+120*HOUR))} onChange={e=>{const hours=Math.round((Date.parse(e.target.value+'-06:00')-selectedAt.getTime())/HOUR);if(Number.isFinite(hours)&&hours>0&&hours<=120){setRangeHours(hours);setPlaying(false);}}}/></label><small>Forecast · {rangeHours} hours</small><button onClick={()=>{setDrawer(null);setTool('linear');}}>View period amounts</button></div>}
     {requiresFrame&&<label className='opacity-control'>Weather transparency <span>{Math.round(opacity*100)}%</span><input aria-label='Weather overlay opacity' type='range' min='.15' max='.85' step='.05' value={opacity} onChange={e=>setOpacity(Number(e.target.value))}/></label>}
     <h3 className="operator-panel-label">Map locations</h3>
     {layerToggle('observations','Station temperatures',forecastTemperatures?'Forecast at weather stations':'Measured temperatures','gauge')}
     {layerToggle('gauges','Stream gauges','Water readings and history','gauge')}
     <label className='layer-toggle'><span className='map-legend-forecast'><Cloud size={15}/></span><span><strong>Community forecasts</strong><small>Environment Canada forecast locations</small></span><input type='checkbox' checked={showForecasts} onChange={e=>setShowForecasts(e.target.checked)}/></label>
     <label className='layer-toggle'><span className='map-legend-warning'/><span><strong>Official weather warnings</strong><small>Affected areas from Environment Canada</small></span><input type='checkbox' checked={showWarnings} onChange={e=>setShowWarnings(e.target.checked)}/></label>
     <details className='operator-extra-layers'><summary>Terrain and rail assets</summary>
     {([{key:'basins',title:'Gauge catchments',description:'Area draining toward a particular stream gauge',icon:'basin'},{key:'snowpack',title:'Basin snowpack',description:'Water stored in the snow · mm',icon:'snow'},{key:'majorBasins',title:'Regional drainage divisions',description:'Broad regions containing many streams and catchments',icon:'basin'},{key:'terrain',title:'Terrain elevation',description:'Elevation colours and shaded relief · NRCan',icon:'basin'},{key:'flow',title:'Mapped stream direction',description:'Published stream arrows · zoom in to level 12+',icon:'basin'},{key:'mileposts',title:'Mile references',description:'Calculated whole miles · labels at zoom 9+',icon:'asset'},{key:'crossings',title:'Rail crossings',description:'Public, private and unknown access',icon:'asset'},{key:'assets',title:'Bridges',description:'Public historical records',icon:'asset'},{key:'culverts',title:'Culverts',description:'Sparse public inventory',icon:'asset'},{key:'stations',title:'Rail stations',description:'Sparse public inventory',icon:'asset'}] as const).map(item=>layerToggle(item.key,item.title,item.description,item.icon))}
     <details className='panel-details'><summary>Catchment coverage</summary><p>{mapBasins?.features.length??0} of {gauges?.gauges.length??0} gauges have a published catchment in this build. {missingCatchments.length>0&&<>No matching boundary: {missingCatchments.map(g=>g.name+' ('+g.station+')').join('; ')}.</>}</p></details>
     {(visible.terrain||visible.flow)&&<div className='layer-explanation'><strong>Elevation & stream direction</strong><p>Colours show elevation. Zoom in to see stream arrows.</p>{visible.terrain&&<><img className='terrain-scale' src={TERRAIN_LEGEND} alt='NRCan elevation colour scale in metres'/><a href={TERRAIN_WMS+'?service=WMS&request=GetCapabilities'} target='_blank' rel='noreferrer'>NRCan elevation source</a></>}{visible.flow&&<><details><summary>Mapping details</summary><p>NHN is static mapping, not maintained since 2022. Stream arrows do not show current flow or confirm a route to a railway crossing.</p></details><a href={FLOW_WMS+'?service=WMS&request=GetCapabilities'} target='_blank' rel='noreferrer'>NRCan hydrography source</a></>}</div>}
     {visible.snowpack&&<div className='layer-explanation'><strong>Snowpack water equivalent</strong><p>Estimated water stored in snow · latest analysis.</p><p>Analysis: {timeLabel(snowpack?.basins[0]?.time)} CST</p><div className='snow-scale'/><span>0 <small>mm water</small> 150+</span></div>}
     {visible.snowpack&&<p className='data-note'>Snowpack estimates: Birch Creek and Carrot River.</p>}</details><details className='panel-details'><summary>Temperature sources</summary><p>Observed: measured station readings. Forecast: Open-Meteo at those station locations. Precipitation playback advances forecast temperatures with the displayed image.</p></details>
     <details className='panel-details'><summary>Layer sources</summary><p>Weather maps: Environment and Climate Change Canada. Point weather: Open-Meteo. Gauge outlines: ECCC/WSC simplified map polygons. Regional divisions: WSA/AAFC. Snowpack: CaLDAS analysis. Gauge history: ECCC/WSC. Each selection shows its source times.</p><a href={base+'docs/MAP-LAYER-DATA.md'} target='_blank' rel='noreferrer'>Read layer methods ↗</a></details>
    </div>:<div className="operator-alerts"><OfficialWarnings snapshot={officialWarnings.snapshot} failed={officialWarnings.failed}/>
     <details className="custom-alerts" open={activeRules>0 || undefined}><summary>Custom threshold alerts</summary><AlertsPanel current={currentChecks.alerts} future={future} rules={rules} onRules={setRules} onSelect={chooseAlert} unavailable={currentChecks.unavailable}/></details></div>}
   </aside>}
   {mode!=='none'&&mode!=='temperature'&&<details className='weather-legend'><summary><span className='legend-weather-dot'/>{currentLabel}<span className='legend-unit'>Key ▾</span></summary>
    {periodMode?<p>Precipitation over {rangeHours} hours · mm of water, including snow. View amounts in Along the line.</p>:product?.status==='available'&&layerTime?<><span className='legend-time'>{mode==='radar'?'Observed ':'Forecast '}{timeLabel(layerTime)} CST</span>{product.legendUrl&&<img src={product.legendUrl} alt={currentLabel+' colour scale'}/>}<small>{mode==='precipitation'&&precipitationMode==='rate'?'Instantaneous model precipitation rate · mm/h.':'Environment Canada'}</small></>:<p className='legend-unavailable'>No layer image available for this time.</p>}
   </details>}
   {(error||outlookError)&&<div className='map-error' role='alert'>{error||outlookError}<button onClick={()=>{setError('');if(outlookError)refreshOutlook();}} aria-label={outlookError?'Retry temperature forecast':'Dismiss message'}><X size={15}/></button></div>}
  </main>
  {observationMode||mode==='none'?<footer className='forecast-control observation-footer map-key' aria-label='Map key'>
    <span><i className="map-legend-rail"/>Mapped railway</span>
    {grouped&&(visible.observations||visible.gauges||showForecasts)&&<span><i className="map-legend-group" aria-hidden="true">#</i>Tap a number for local conditions</span>}
    {!grouped&&visible.observations&&<span><i className="map-legend-station">°C</i>Weather station</span>}
    {!grouped&&visible.gauges&&<span><i className="map-legend-gauge">G</i>Water gauge</span>}
    {!grouped&&showForecasts&&<span><i className="map-legend-forecast"><Cloud size={13}/></i>Forecast</span>}
    {showWarnings&&officialAlertCount>0&&<span><i className="map-legend-warning"/>Warning area</span>}
  </footer>:<footer className='forecast-control'>
   <button className='play-control' disabled={requiresFrame&&(!product||!layerTime)} onClick={()=>{if(!playing&&(frame?.status==='error'||frame?.status==='unavailable'))setWeatherRequest(v=>v+1);if(mode==='radar'){if(radarPosition===radarTimes.length-1)setRadarIndex(0);}else if(offset===maxOffset)setOffset(0);setPlaying(!playing);}} aria-label={playing?'Pause weather animation':'Play weather animation'}>{playing?<Pause size={18}/>:<Play size={18}/>}</button>
   <div className='forecast-date'><strong>{mode==='radar'?'Observed radar':mode==='temperature'?'Forecast temperatures · +'+offset+'h':'Forecast · +'+offset+'h'}</strong><span>{timeLabel(mode==='radar'?layerTime:forecastAt.toISOString())} CST</span></div>
   {mode==='radar'?<div className='timeline-main'><div className='timeline-labels'><span>{timeLabel(radarTimes[0])} CST</span><button onClick={()=>{setRadarIndex(null);setPlaying(false);}}>Latest</button></div><input aria-label='Radar observation frame' type='range' min='0' max={Math.max(0,radarTimes.length-1)} step='1' value={radarPosition} onChange={e=>{setRadarIndex(Number(e.target.value));setPlaying(false);}}/></div>:<div className='timeline-main'><div className='timeline-labels'><button onClick={()=>{changeOffset(0);setPlaying(false);}}>Now</button>{(maxOffset===168?[24,72,168]:[24,48,72]).map(h=><button key={h} onClick={()=>{changeOffset(h);setPlaying(false);}}>+{h}h</button>)}</div><input aria-label='Forecast hour offset' type='range' min='0' max={maxOffset} step='1' value={offset} onChange={e=>{changeOffset(Number(e.target.value));setPlaying(false);}}/></div>}
   <div className='time-step-buttons'><button aria-label='Previous weather frame' disabled={mode==='radar'?radarPosition===0:offset===0} onClick={()=>{if(mode==='radar')setRadarIndex(radarPosition-1);else changeOffset(offset-1);setPlaying(false);}}><ChevronLeft size={18}/></button><button aria-label='Next weather frame' disabled={mode==='radar'?radarPosition===radarTimes.length-1:offset===maxOffset} onClick={()=>{if(mode==='radar')setRadarIndex(radarPosition+1);else changeOffset(offset+1);setPlaying(false);}}><ChevronRight size={18}/></button></div>
  </footer>}
  {tool&&<div className='tool-modal-backdrop' onClick={closeTool}><section className='tool-modal' role='dialog' aria-modal='true' aria-label={tool==='linear'?'Along the line':tool==='ai'?'AI briefing':tool==='scenario'?'Water scenario':tool==='reports'?'Field reports':'Sources and information'} onClick={e=>e.stopPropagation()}><div className='tool-modal-heading'><strong>{tool==='linear'?'Along the line':tool==='ai'?'AI briefing':tool==='scenario'?'Water scenario':tool==='reports'?'Field reports':'Sources & information'}</strong><button aria-label='Close tool' onClick={closeTool}><X size={22}/></button></div><div className='secondary-tools'>
   {tool==='linear'&&network&&<><label className="operator-forecast-route">Subdivision <select aria-label="Forecast subdivision" value={subdivision} onChange={e=>{setSubdivision(e.target.value);rememberSubdivision(e.target.value);}}><option value="">Choose a subdivision</option>{network.subdivisions.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>{subdivision&&<LinearWeather network={network} subdivision={subdivision} weather={weather} now={anchor} selectedAt={forecastAt} periodStart={periodMode?selectedAt:undefined} periodHours={periodMode?rangeHours:undefined} selected={selectedSample?.id??''} onSelect={chooseSample}/>}</>}
   {tool==='ai'&&<AIBrief context={context}/>}
   {tool==='scenario'&&<Analysis summary={selectedSummary} gauges={gauges} initialInput={scenario?.input} onScenario={onScenario}/>}
   {tool==='reports'&&<Observations observations={reports} onChange={setReports} startOpen={location.hash===reportEntryHash}/>}
   {tool==='about'&&<div className='about-content'><h2>Weather, along the railway.</h2><p>RWP brings together the north line, its connected branches, weather, stream gauges and watershed information.</p><p>Forecasts and custom alerts support awareness and inspection planning. They do not establish safe track conditions or replace railway instructions.</p><h3>Coverage</h3><p>{network?.subdivisions.map(s=>s.name).join(' · ')}</p><FeedHealth now={now}/><a href={base+'data/pilot-scorecard.json'} target='_blank' rel='noreferrer'>Birch and Armley pilot scorecard (JSON)</a><a href='https://api.weather.gc.ca/collections/weather-alerts' target='_blank' rel='noreferrer'>Environment Canada weather alerts source</a><h3>Public historical data</h3><p>Select a gauge, then Browse history and choose a period-ending date. Select an observed temperature station to choose an exact archive date. Temperature archives contain daily mean, minimum and maximum; they do not recreate an exact-hour weather map. Missing dates remain unavailable.</p><a href={base+'data/water-coverage.json'} target='_blank' rel='noreferrer'>Gauge archive coverage and downloads</a><a href={base+'data/temperature-observations.json'} target='_blank' rel='noreferrer'>Temperature station directory and archive paths</a><h3>Read the sources</h3>{['DATA-SOURCES','METHODS','MAP-LAYER-DATA','GAUGE-HISTORY','RESEARCH','AI','MODEL-EXTENSIONS','RAILWAY-ASSETS','OBSERVED-TEMPERATURES','WATER-COVERAGE'].map(name=><a key={name} href={base+'docs/'+name+'.md'} target='_blank' rel='noreferrer'>{name.replaceAll('-',' ').toLowerCase()} <ExternalLink size={14}/></a>)}<p>{network?.metadata.attribution} Historical geometry and calculated mileposts require confirmation.</p><a href={repository} target='_blank' rel='noreferrer'>Project on GitHub <ExternalLink size={14}/></a></div>}
  </div></section></div>}
 </div>;
}
