import {useEffect, useMemo, useState} from 'react';
import {ArrowUpRight, CalendarDays, CloudSun, Map as MapIcon, MapPin, Thermometer, Waves} from 'lucide-react';
import type {ForecastPoint, Gauge, Sample, TemperatureObservation} from '../types';
import {fmt, timeLabel} from '../lib/presentation';
import {refreshForecast} from '../lib/feeds';
import {useDataFile} from '../lib/useDataFile';
import {summarizeWeather} from '../lib/weather';
import {ageLabel, chosenSample, locationLabel, nearbyReading, observationAge, parseCommunities, parseGauges, parseLocations, parseStations, parseWeather} from '../map/daily-dashboard';
import {mapHref, rememberSubdivision} from '../map/workspace-route';
import {refreshTemperatureObservation} from '../map/temperature-feed';
import {HOUR, hourDate, sumHours} from '../map/weather';
import {OfficialForecast} from './OfficialForecast';
import {OfficialWarnings, useOfficialWarnings} from './OfficialWarnings';
import './daily-dashboard.css';

const savedKey='rwp-daily-location-v1';
const tempTime=(s:TemperatureObservation)=>Number.isFinite(s.temperatureC) ? s.observedAt : null;
const gaugeTime=(g:Gauge)=>Number.isFinite(g.levelM)||Number.isFinite(g.dischargeM3s) ? g.time : null;
const dateFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Regina',weekday:'long',month:'long',day:'numeric',year:'numeric'});
const openExternal={target:'_blank',rel:'noreferrer'} as const;
function savedLocation() {
  try {return window.localStorage.getItem(savedKey);} catch {return null;}
}

function ReadTime({at,now,limit}:{at:string;now:Date;limit:number}) {
  const age=observationAge(at,now);
  if (age===null) return null;
  return <p className="daily-read-time"><span className={age>limit*HOUR?'daily-older':''}>{age>limit*HOUR?'Older reading · ':''}{ageLabel(age)}</span>
    <time dateTime={at}>{timeLabel(at)} CST</time></p>;
}

function MapLink({kind,id,label}:{kind:'observation'|'gauge'|'track';id:string;label:string}) {
  return <a className="daily-detail-link" href={mapHref(kind,id)}>{label} <ArrowUpRight size={15} aria-hidden="true"/></a>;
}

function forecastIsCurrent(point:ForecastPoint|undefined, now:Date) {
  const age=observationAge(point?.fetchedAt??null,now);
  return age!==null && age<=6*HOUR;
}

// Recheck only the selected point or station if the scheduled snapshot is stale.
function useSelectedForecast(sample:Sample|undefined,cached:ForecastPoint|undefined,ready:boolean,now:Date) {
  const [updated,setUpdated]=useState<ForecastPoint|null>(null);
  const point=updated && updated.sampleId===sample?.id &&
    (observationAge(cached?.fetchedAt??null,now)===null || Date.parse(updated.fetchedAt)>Date.parse(cached!.fetchedAt)) ? updated : cached;
  const fresh=forecastIsCurrent(point,now);
  const period=Math.floor(now.valueOf()/(15*60_000));
  useEffect(()=>{
    if (!sample || !ready || fresh) return;
    const controller=new AbortController();
    const timer=window.setTimeout(()=>controller.abort(),20_000);
    refreshForecast([sample],controller.signal).then(snapshot=>{
      if (!controller.signal.aborted) setUpdated(snapshot.points[sample.id]);
    }).catch(()=>{}).finally(()=>window.clearTimeout(timer));
    return ()=>{window.clearTimeout(timer);controller.abort();};
  },[sample,ready,fresh,period]);
  return point;
}

function useSelectedTemperature(station:TemperatureObservation|undefined,now:Date) {
  const [updated,setUpdated]=useState<TemperatureObservation|null>(null);
  const cachedTime=station && observationAge(tempTime(station),now)!==null ? Date.parse(station.observedAt!) : -Infinity;
  const obs=updated && updated.id===station?.id && observationAge(updated.observedAt,now)!==null &&
    Date.parse(updated.observedAt!)>=cachedTime ? updated : station;
  const age=obs?observationAge(tempTime(obs),now):null;
  const fresh=age!==null && age<=3*HOUR;
  const period=Math.floor(now.valueOf()/(15*60_000));
  useEffect(()=>{
    if (!station || fresh) return;
    const controller=new AbortController();
    refreshTemperatureObservation(station,controller.signal).then(result=>{
      if (!controller.signal.aborted) setUpdated(result);
    }).catch(()=>{});
    return ()=>controller.abort();
  },[station,fresh,period]);
  return obs;
}

export default function DailyDashboard() {
  const locations=useDataFile('daily-locations.json',parseLocations);
  const stations=useDataFile('temperature-observations.json',parseStations,true);
  const water=useDataFile('gauges.json',parseGauges,true);
  const weather=useDataFile('weather.json',parseWeather,true);
  const communities=useDataFile('official-forecasts.json',parseCommunities,true);
  const alerts=useOfficialWarnings();
  const [selected,setSelected]=useState<string|null>(savedLocation);
  const [,updateClock]=useState(0);
  const now=new Date();
  useEffect(()=>{
    const tick=()=>updateClock(value=>value+1);
    const timer=window.setInterval(tick,60_000);
    document.addEventListener('visibilitychange',tick);
    return ()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',tick);};
  },[]);
  const sample=locations.data?chosenSample(locations.data,selected):undefined;
  const route=useMemo(()=>locations.data?.samples.filter(s=>s.subdivision===sample?.subdivision)??[],[locations.data,sample?.subdivision]);
  const subdivision=locations.data?.subdivisions.find(s=>s.name===sample?.subdivision);
  const station=sample && nearbyReading(sample,stations.data??[],75,tempTime,3,now);
  const closestGauge=sample && nearbyReading(sample,water.data??[],25,gaugeTime,6,now);
  const gauge=closestGauge?.item;
  const obs=useSelectedTemperature(station?.item,now);
  const gaugeAt=gauge && observationAge(gaugeTime(gauge),now)!==null ? gauge.time : null;
  const tempAt=obs && observationAge(tempTime(obs),now)!==null ? obs.observedAt : null;
  const point=useSelectedForecast(sample,sample?weather.data?.points[sample.id]:undefined,!!weather.data||weather.failed,now);
  const fresh=forecastIsCurrent(point,now);
  const start=hourDate(now),end=new Date(start.valueOf()+24*HOUR);
  const summary=summarizeWeather(fresh?point:undefined,now);
  const snow=fresh?sumHours(point,'snowfall',start,24):null;
  const hasForecast=[summary.minTempC,summary.maxTempC,summary.liquidRain24Mm,snow,summary.maxGustKmh].some(v=>v!==null);
  function choose(id:string) {
    const chosen=locations.data?.samples.find(s=>s.id===id);
    if(chosen)rememberSubdivision(chosen.subdivision);
    setSelected(id);
    try {window.localStorage.setItem(savedKey,id);} catch { /* The location still applies in this tab. */ }
  }
  return <main className="daily-dashboard">
    <header className="daily-heading">
      <div><p className="daily-date"><CalendarDays size={15} aria-hidden="true"/>{dateFormat.format(now)}</p><h1>Weather and water</h1></div>
      {sample && <a className="daily-map-link" href={mapHref('subdivision',sample.subdivision)}><MapIcon size={17} aria-hidden="true"/>View subdivision on map</a>}
    </header>
    {!sample || !subdivision || !locations.data ? <div className="daily-pending" role="status">
      {locations.failed?<><p>Rail locations could not load.</p><button onClick={locations.retry}>Try again</button> <a href="#map">Open railway map</a></>:'Loading rail locations…'}
    </div>:<>
      <div className="daily-location-controls">
        <span className="daily-location-icon" aria-hidden="true"><MapPin size={21}/></span>
        <label>Subdivision<select value={sample.subdivision} onChange={e=>{const first=locations.data?.samples.find(s=>s.subdivision===e.target.value);if(first)choose(first.id);}}>
          {locations.data.subdivisions.map(s=><option key={s.name}>{s.name}</option>)}</select></label>
        <label>Rail location<select value={sample.id} onChange={e=>choose(e.target.value)}>
          {route.map(s=><option value={s.id} key={s.id}>{locationLabel(s,route,communities.data??[],water.data??[],stations.data??[])}</option>)}</select></label>
      </div>
      <div className="daily-alert-strip"><OfficialWarnings location={sample} snapshot={alerts.snapshot} failed={alerts.failed}/></div>
      <div className="daily-readings">
        <section className="daily-card daily-weather" aria-labelledby="daily-weather-title">
          <h2 id="daily-weather-title"><Thermometer size={21} aria-hidden="true"/>Observed weather</h2>
          {obs && station ? <><h3>{obs.name}</h3><p className="daily-distance">Weather station · {fmt(station.km,1)} km from rail location</p>
            {tempAt ? <><p className="daily-reading">{fmt(obs.temperatureC,1)} <span>°C</span></p><ReadTime at={tempAt} now={now} limit={3}/></> : <p className="daily-empty">No measured temperature available.</p>}
            <MapLink kind="observation" id={obs.id} label="Open station on map"/>
          </> : <p className="daily-empty">{stations.failed?'Weather stations unavailable.':stations.data?'No covered weather station within 75 km.':'Loading weather stations…'} {stations.failed && <button onClick={stations.retry}>Retry</button>}</p>}
        </section>
        <section className="daily-card daily-water" aria-labelledby="daily-water-title">
          <h2 id="daily-water-title"><Waves size={22} aria-hidden="true"/>Water gauge</h2>
          {gauge && closestGauge ? <><h3>{gauge.name}</h3><p className="daily-distance">{gauge.provider??'Public'} gauge · {fmt(closestGauge.km,1)} km from rail location</p>
            {gaugeAt ? <><div className="daily-water-values">
              {Number.isFinite(gauge.levelM) && <p className="daily-reading">{fmt(gauge.levelM,3)} <span>m <small>level</small></span></p>}
              {Number.isFinite(gauge.dischargeM3s) && <p className="daily-reading">{fmt(gauge.dischargeM3s,2)} <span>m³/s <small>flow</small></span></p>}
            </div><ReadTime at={gaugeAt} now={now} limit={6}/></> : <p className="daily-empty">No water reading available.</p>}
            <div className="daily-refs"><MapLink kind="gauge" id={gauge.station} label="Open gauge on map"/>{(!gaugeAt || now.getTime()-Date.parse(gaugeAt)>6*HOUR) && /^https:\/\//.test(gauge.sourceUrl) && <a href={gauge.sourceUrl} {...openExternal}>Gauge source ↗</a>}</div>
          </> : <p className="daily-empty">{water.failed?'Water gauges unavailable.':water.data?'No covered gauge within 25 km.':'Loading water gauges…'} {water.failed && <button onClick={water.retry}>Retry</button>}</p>}
        </section>
      </div>
      <section className="daily-forecast" aria-labelledby="daily-forecast-title">
        <div className="daily-forecast-head"><div><h2 id="daily-forecast-title"><CloudSun size={23} aria-hidden="true"/>Next 24 hours</h2>
          <p>{timeLabel(start.toISOString())} – {timeLabel(end.toISOString())} CST</p></div>
          <MapLink kind="track" id={sample.id} label="Open forecast on map"/></div>
        {hasForecast ? <><dl className="daily-metrics">
          <div><dt>Low / high</dt><dd>{fmt(summary.minTempC,0)} / {fmt(summary.maxTempC,0)} <span>°C</span></dd></div>
          <div><dt>Liquid rain</dt><dd>{fmt(summary.liquidRain24Mm)} <span>mm</span></dd></div>
          <div><dt>Snowfall</dt><dd>{fmt(snow)} <span>cm</span></dd></div>
          <div><dt>Peak gust</dt><dd>{fmt(summary.maxGustKmh,0)} <span>km/h</span></dd></div>
        </dl><p className="daily-model-source">Open-Meteo rail forecast · retrieved {timeLabel(point?.fetchedAt)} CST</p></>
          : <p className="daily-empty">{!weather.data && !weather.failed?'Loading the hourly forecast…':point && !fresh?'The saved hourly forecast is out of date.':'The 24-hour rail forecast is unavailable.'}</p>}
        <div className="daily-federal"><OfficialForecast forecasts={communities.data??[]} location={sample} now={now} modelStale={!hasForecast} collapseDated/></div>
      </section>
    </>}
  </main>;
}
