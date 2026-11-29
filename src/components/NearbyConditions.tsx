import {OfficialForecast,type CommunityForecast} from './OfficialForecast';
import type {Gauge,Network,TemperatureObservation,WeatherSnapshot} from '../types';
import {fmt,timeLabel} from '../lib/presentation';
import {summarizeWeather} from '../lib/weather';
import {HOUR,hourDate,sumHours} from '../map/weather';
import {nearestLocation,type Location} from '../map/locations';

export default function NearbyConditions({federalForecasts,location,chainId,network,weather,gauges,stations,showStation,showGauge,at,now,onGauge,onStation}:{
  federalForecasts:CommunityForecast[];location:Location;chainId?:string;network:Network;weather:WeatherSnapshot|null;
  gauges:Gauge[];stations:TemperatureObservation[];showStation:boolean;showGauge:boolean;at:Date;now:Date;
  onGauge:(id:string)=>void;onStation?:(id:string)=>void;
}){
  const station=nearestLocation(location,stations,75),gauge=nearestLocation(location,gauges,25);
  const sample=nearestLocation(location,chainId?network.samples.filter(p=>p.chainId===chainId):network.samples,40);
  const point=sample?weather?.points[sample.item.id]:undefined;
  const start=hourDate(at);
  const reading=(t:string|null)=>t && Date.parse(t)<=now.getTime() && Number.isFinite(Date.parse(t));
  const stale=(t:string,limit:number)=>now.getTime()-Date.parse(t)>limit*HOUR;
  const day=(offset:number)=>new Date(start.getTime()+offset*24*HOUR);
  return <div className="nearby-conditions">
    {showStation&&<section><h3>Measured weather</h3>{station?<>
      <button type="button" className="nearby-name" onClick={()=>onStation?.(station.item.id)}>{station.item.name} · {fmt(station.km,1)} km away</button>
      {reading(station.item.observedAt)&&station.item.temperatureC!=null?<p><strong>{fmt(station.item.temperatureC)} °C</strong> · {timeLabel(station.item.observedAt)} CST{stale(station.item.observedAt!,3)?' · stale':''}</p>:<p>Temperature reading unavailable.</p>}
    </>:<p>No covered station within 75 km.</p>}</section>}
    {showGauge&&<section><h3>Nearby water gauge</h3>{gauge?<>
      <button type="button" className="nearby-name" onClick={()=>onGauge(gauge.item.station)}>{gauge.item.name} · {fmt(gauge.km,1)} km away</button>
      {reading(gauge.item.time)?<><p>{[gauge.item.levelM!=null&&fmt(gauge.item.levelM,3)+' m level',gauge.item.dischargeM3s!=null&&fmt(gauge.item.dischargeM3s,2)+' m³/s flow'].filter(Boolean).join(' · ')||'Reading unavailable'}</p>
      <small>{gauge.item.provider??'Public gauge'} · {timeLabel(gauge.item.time)} CST{stale(gauge.item.time!,6)?' · stale':''}</small></>:<p>Water reading unavailable.</p>}
    </>:<p>No covered gauge within 25 km.</p>}</section>}
    <OfficialForecast forecasts={federalForecasts} location={location} now={now} modelStale={!point||stale(point.fetchedAt,6)}/>
    <section><h3>72-hour rail forecast</h3>{sample&&point?<>
      <p>{sample.item.subdivision} forecast sample · {fmt(sample.km,1)} km away</p>
      <small>From {timeLabel(start.toISOString())} CST · three 24-hour periods</small>
      <table className="rail-outlook"><thead><tr><th>Hours</th><th>Rain<br/>mm</th><th>Snow<br/>cm</th><th>Gust<br/>km/h</th><th>Low/high<br/>°C</th></tr></thead>
        <tbody>{[0,1,2].map(i=>{
          const t=day(i),s=summarizeWeather(point,t);
          return <tr key={i}><th>{i*24}–{(i+1)*24}</th><td>{fmt(s.liquidRain24Mm)}</td><td>{fmt(sumHours(point,'snowfall',t,24))}</td><td>{fmt(s.maxGustKmh,0)}</td><td>{fmt(s.minTempC,0)} / {fmt(s.maxTempC,0)}</td></tr>;
        })}</tbody></table>
      <small>Open-Meteo · retrieved {timeLabel(point.fetchedAt)} CST{stale(point.fetchedAt,6)?' · stale':''}. Model issue time unavailable. A dash means incomplete data.</small>
    </>:<p>Rail forecast unavailable for this location.</p>}</section>
  </div>;
}
