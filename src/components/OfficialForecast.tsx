import {timeLabel} from '../lib/presentation';
import {nearestLocation,type Location} from '../map/locations';

export interface CommunityForecast extends Location {
  id:string;name:string;issuedAt:string;sourceUrl:string;periods:{name:string;summary:string}[];
}

export function OfficialForecast({forecasts,location,now,modelStale,collapseDated=false}:{forecasts:CommunityForecast[];location:Location;now:Date;modelStale:boolean;collapseDated?:boolean}){
  const named=forecasts.filter(f=>typeof f.sourceUrl==='string' && f.sourceUrl.startsWith('https://weather.gc.ca/') && Array.isArray(f.periods) && f.periods.length);
  const closest=nearestLocation(location,named.filter(f=>Date.parse(f.issuedAt)<=now.getTime()),100);
  const bulletin=closest?.item;
  const locationPage='https://weather.gc.ca/en/location/index.html?coords='+location.lat.toFixed(3)+','+location.lon.toFixed(3);
  if(!bulletin || !closest)return <p><a href={nearestLocation(location,named,100)?.item.sourceUrl??locationPage} target="_blank" rel="noreferrer">Open the official Environment Canada area forecast</a></p>;
  const stale=now.getTime()-Date.parse(bulletin.issuedAt)>18*3_600_000;
  const body=<><p>{bulletin.name} · {Math.round(closest.km)} km from selection</p>
    <small>Issued {timeLabel(bulletin.issuedAt)} CST{stale?' · dated forecast':''}</small>
    {bulletin.periods.slice(0,3).map((period,i)=><p key={i}><strong>{period.name}</strong> · {period.summary}</p>)}
    <a href={bulletin.sourceUrl} target="_blank" rel="noreferrer">Full Environment Canada forecast</a></>;
  if(stale && collapseDated)return <details className="selection-details"><summary>Dated Environment Canada forecast · {bulletin.name} · issued {timeLabel(bulletin.issuedAt)} CST</summary>{body}</details>;
  return modelStale?<section><h3>Environment Canada area forecast</h3>{body}</section>
    :<details className="selection-details"><summary>Environment Canada area forecast</summary>{body}</details>;
}
