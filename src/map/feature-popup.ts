import type {MapProps} from './contracts';
import {nearestLocation, type Location} from './locations';
import {forecastFresh, HOUR, hourDate, sumHours} from './weather';
import {temperatureAt} from './temperature-outlook';
import {fmt,timeLabel} from '../lib/presentation';
import {summarizeWeather} from '../lib/weather';
import {observationAge} from './daily-dashboard';

export type MapFeature = 'station'|'gauge'|'rail'|'asset'|'basin'|'snow'|'regional';
export interface PopupFacts {title:string; category:string; lines:string[]}
const measured=(n:number|null|undefined,unit:string,digits=1)=>Number.isFinite(n)?fmt(n,digits)+' '+unit:'Unavailable';
const clock=(s:string)=>timeLabel(s)+' CST';
const stamp=(s:string|null,limit:number,now:Date)=>{
  const age=observationAge(s,now);
  return age===null ? 'Reading time unavailable' : clock(s!)+(age>limit*HOUR?' · older reading':'');
};
export function featureFacts(kind:MapFeature,id:string,location:Location,p:MapProps,now=new Date()):PopupFacts|null {
  if (kind==='station') {
    const s=p.showObservations && p.observations?.find(s=>s.id===id);
    if (!s) return null;
    if (p.temperatureForecasts) {
      const f=p.temperatureForecasts[id], at=p.temperatureAt??p.now;
      const age=observationAge(f?.fetchedAt??null,now);
      return {title:s.name,category:'Station forecast · Open-Meteo',lines:[
        measured(age!==null?temperatureAt(f,at):null,'°C')+' · '+clock(at.toISOString()),
        f && age!==null ? 'Retrieved '+clock(f.fetchedAt)+(age>6*HOUR?' · dated forecast':'') : 'Forecast retrieval time unavailable']};
    }
    return {title:s.name,category:'Observed weather · '+(s.provider||'ECCC'),lines:[
      measured(observationAge(s.observedAt,now)!==null?s.temperatureC:null,'°C'),stamp(s.observedAt,3,now)]};
  }
  if (kind==='gauge') {
    const g=p.showGauges && p.gauges?.find(g=>g.station===id);
    if (!g) return null;
    const dated=observationAge(g.time,now)!==null;
    return {title:g.name,category:'Water gauge · '+(g.provider||'ECCC'),lines:[
      'Level '+measured(dated?g.levelM:null,'m',3),'Flow '+measured(dated?g.dischargeM3s:null,'m³/s',2),stamp(g.time,6,now)]};
  }
  if (kind==='rail') {
    const rail=p.network.tracks.features.find(f=>f.properties.id===id);
    if (!rail) return null;
    const station=nearestLocation(location,p.observations??[],75);
    const sample=nearestLocation(location,p.network.samples.filter(s=>s.chainId===id),40);
    const point=sample?p.weather?.points[sample.item.id]:undefined;
    const lines:string[]=[];
    if (station && observationAge(station.item.observedAt,now)!==null && Number.isFinite(station.item.temperatureC))
      lines.push('Observed '+measured(station.item.temperatureC,'°C')+' · '+station.item.name+' ('+fmt(station.km,1)+' km)',stamp(station.item.observedAt,3,now));
    const age=observationAge(point?.fetchedAt??null,now);
    const at=hourDate(p.temperatureAt??new Date(p.now.valueOf()+p.offset*HOUR));
    const summary=summarizeWeather(point,at),snow=sumHours(point,'snowfall',at,24);
    if (sample && point && age!==null && forecastFresh(point,now) && [summary.liquidRain24Mm,summary.maxGustKmh,snow].some(v=>v!==null)) {
      lines.push('24-hour rail forecast from '+clock(at.toISOString()),
        ['Rain '+measured(summary.liquidRain24Mm,'mm'),'Snow '+measured(snow,'cm'),'Gust '+measured(summary.maxGustKmh,'km/h',0)].join(' · '),
        'Open-Meteo · '+fmt(sample.km,1)+' km to forecast point · retrieved '+clock(point.fetchedAt));
    } else {
      const near=nearestLocation(location,(p.officialWeather?.forecasts??[]).filter(f=>f.periods?.[0]?.summary &&
        observationAge(f.issuedAt,now)!==null && now.valueOf()-Date.parse(f.issuedAt)<=18*HOUR),100);
      if (near) lines.push('Area forecast · '+near.item.name+' ('+fmt(near.km,1)+' km)',
        near.item.periods[0].name+' · '+near.item.periods[0].summary,'Environment Canada · issued '+clock(near.item.issuedAt));
      else lines.push(age!==null && age>6*HOUR?'Rail forecast is out of date.':'Rail forecast unavailable for this location.');
    }
    return {title:rail.properties.subdivision+' subdivision',category:'Railway',lines};
  }
  if (kind==='asset') {
    const asset=p.network.assets.features.find(f=>f.properties.id===id);
    if (!asset) return null;
    const a=asset.properties;
    const visible=a.kind==='milepost'?p.assetVisibility?.mileposts:a.kind==='crossing'?p.assetVisibility?.crossings:a.kind==='station'?p.assetVisibility?.stations:a.kind==='culvert'?p.assetVisibility?.culverts:p.showAssets;
    if (!visible) return null;
    return {title:a.name||a.kind,category:'Rail asset · '+a.subdivision,lines:[a.mp==null?'Mileage unavailable':'Calculated mile '+fmt(a.mp,2),'Public rail inventory']};
  }
  if (kind==='regional') {
    const f=p.showMajorBasins && p.majorBasins?.features.find(f=>f.properties?.id===id);
    return f?{title:String(f.properties?.name??'Drainage division'),category:'Regional drainage division',lines:['Public watershed boundary']} : null;
  }
  const f=p.basins?.features.find(f=>String(f.properties?.StationNum)===id);
  if (!f || (kind==='snow'?!p.showSnowpack:!p.showBasins)) return null;
  const lines=['Gauge '+id];
  if (kind==='snow') {
    const estimate=p.snowpack?.basins.find(b=>b.station===id);
    lines.push('Snow water equivalent '+measured(estimate?.sweMm,'mm'),
      estimate?.time?'CaLDAS analysis · '+clock(estimate.time):'Analysis time unavailable');
  } else if (typeof f.properties?.Area_km2==='number') lines.push('Mapped area '+fmt(f.properties.Area_km2,0)+' km²');
  return {title:String(f.properties?.NameNom??id),category:kind==='snow'?'Snowpack analysis':'Gauge catchment',lines};
}
