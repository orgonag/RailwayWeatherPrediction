import {useEffect,useState} from 'react';
import {timeLabel} from '../lib/presentation';
type Feed = {label:string;state:'updated'|'partial'|'retained'|'unavailable';checkedAt:string;lastSuccessAt:string|null;dataAt:string|null;expectedIntervalHours:number};
interface Status {checkedAt:string;release:string;feeds:Record<string,Feed>}
export default function FeedHealth({now}:{now:Date}){
  const [status,setStatus]=useState<Status|null>(null);
  useEffect(()=>{
    const abort=new AbortController();
    fetch(import.meta.env.BASE_URL+'data/feed-status.json',{signal:abort.signal,cache:'no-cache'})
      .then(async r=>{if(!r.ok)throw Error();const s:Status=await r.json();
        if(s.feeds && typeof s.feeds==='object' && !abort.signal.aborted)setStatus(s);})
      .catch(()=>{});
    return()=>abort.abort();
  },[]);
  return <section className="feed-health"><h3>Published feed status</h3>
    {status?<><p>Site checked {timeLabel(status.checkedAt)} CST</p><dl>{Object.entries(status.feeds).map(([key,feed])=>{
      const late=now.getTime()-Date.parse(feed.checkedAt)>feed.expectedIntervalHours*3_600_000;
      const state={updated:'Updated',partial:'Partial coverage',retained:'Saved data',unavailable:'Unavailable'}[feed.state];
      return <div key={key}><dt>{feed.label}</dt><dd>{state}{late?' · update overdue':''}<small>{feed.dataAt?'Data '+timeLabel(feed.dataAt)+' CST':'Data time unavailable'} · last successful check {feed.lastSuccessAt?timeLabel(feed.lastSuccessAt)+' CST':'unavailable'}</small></dd></div>;
    })}</dl></>:<p>Published feed status unavailable.</p>}
  </section>;
}
