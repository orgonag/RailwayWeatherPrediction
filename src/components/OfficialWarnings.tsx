import {useEffect,useState} from 'react';
import {timeLabel} from '../lib/presentation';
import type {Location} from '../map/locations';
import {activeWarnings,currentWarnings,isWarningSnapshot,officialWarningPage,originalBulletin,warningIntervalMs,warningsAt,type WarningSnapshot} from '../map/warnings';

export function useOfficialWarnings(){
  const [snapshot,setSnapshot]=useState<WarningSnapshot|null>(null);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const abort=new AbortController();
    let checked=0,pending=false;
    async function refresh(){
      if(pending||document.visibilityState==='hidden'||Date.now()-checked<warningIntervalMs)return;
      pending=true;checked=Date.now();
      try {
        const result=await currentWarnings(AbortSignal.any([abort.signal,AbortSignal.timeout(25_000)]));
        if(!abort.signal.aborted){setSnapshot(result);setFailed(false);}
      } catch {if(!abort.signal.aborted)setFailed(true);}
      finally{pending=false;}
    }
    void (async()=>{
      try {
        const response=await fetch(import.meta.env.BASE_URL+'data/warnings.json',{signal:abort.signal});
        if(!response.ok)throw Error();
        const data=await response.json();
        if(!isWarningSnapshot(data))throw Error();
        if(abort.signal.aborted)return;
        setSnapshot(data);
        checked=Math.min(Date.now(),Date.parse(data.fetchedAt));
      }catch{/* The official service can still supply the current data. */}
      if(!abort.signal.aborted)void refresh();
    })();
    const timer=setInterval(refresh,60_000);
    document.addEventListener('visibilitychange',refresh);
    return()=>{abort.abort();clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
  },[]);
  return {snapshot,failed};
}

export function OfficialWarnings({snapshot,failed,location,now=new Date()}:{snapshot?:WarningSnapshot|null;failed?:boolean;location?:Location;now?:Date}){
  const inside=snapshot?(location?warningsAt(snapshot,location,now):activeWarnings(snapshot,now)):null;
  const age=snapshot?now.getTime()-Date.parse(snapshot.fetchedAt):Infinity;
  const recent=!failed && age>=0 && age<=warningIntervalMs;
  return <section className="official-warnings" aria-label="Official weather alerts">
    <h3>Official weather alerts</h3>
    {!location&&<p className="warning-coverage">Southern rail monitoring area, including adjacent parts of Alberta and Manitoba.</p>}
    {inside?.map(({id,properties:p})=><article key={id}>
      <a href={originalBulletin(id)} target="_blank" rel="noreferrer">{p.alert_name_en} · {p.feature_name_en}</a>
      <p>Published {timeLabel(p.publication_datetime)} CST · expires {timeLabel(p.expiration_datetime)} CST</p>
    </article>)}
    {inside===null?<p>{location?'Current warning coverage unavailable for this location.':'Current warning status is unavailable.'}</p>
      :!recent?<p>Latest alert status unconfirmed. <a href={officialWarningPage} target="_blank" rel="noreferrer">Check Environment Canada</a>.</p>
      :inside.length===0?<p>{location?'No active alerts in the selected area.':'No active bulletins in the monitored region.'}</p>:null}
    {snapshot&&<small>Environment Canada · checked {timeLabel(snapshot.fetchedAt)} CST</small>}
    {!snapshot&&<a href={officialWarningPage} target="_blank" rel="noreferrer">Check Environment Canada</a>}
  </section>;
}
