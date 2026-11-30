import { useState } from 'react';
import { Download, ExternalLink, MessageSquare, Plus, Trash2 } from 'lucide-react';
import type { Observation } from '../types';
import { timeLabel } from '../lib/presentation';

export function download(name:string,text:string,type='application/json') {
  const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export default function Observations({observations,onChange,startOpen=false}:{observations:Observation[];onChange:(v:Observation[])=>void;startOpen?:boolean}) {
  const [open,setOpen]=useState(startOpen),[error,setError]=useState('');
  function add(e:React.FormEvent<HTMLFormElement>) {
    e.preventDefault();const form=e.currentTarget,f=new FormData(form),get=(key:string)=>String(f.get(key)||'').trim();
    const sourceUrl=get('sourceUrl');
    if(!/^https?:\/\//i.test(sourceUrl)){setError('Use an http or https original-source link.');return;}
    const observedAt=get('observedAt')?`${get('observedAt')}:00-06:00`:null,publishedAt=get('publishedAt')?`${get('publishedAt')}:00-06:00`:null;
    if([observedAt,publishedAt].some(t=>t&&(!Number.isFinite(Date.parse(t))||Date.parse(t)>Date.now()))){setError('Report timestamps must be valid past times in CST. Leave unknown times blank.');return;}
    const lat=null,lon=null;
    const item:Observation={id:crypto.randomUUID(),location:get('location'),lat,lon,observedAt,publishedAt,sourceUrl,text:get('text'),verification:get('checked')?'source-checked':'unverified'};
    onChange([...observations,item]);form.reset();setOpen(false);setError('');
  }
  return <section className="observations panel"><div className="panel-title"><div><h3><MessageSquare size={18}/> Field reports</h3></div><div className="button-row">{observations.length>0&&<button className="icon-button" title="Export observations" aria-label="Export observations" onClick={()=>download('rwp-observations.json',JSON.stringify(observations,null,2))}><Download size={16}/></button>}<button className="button secondary" onClick={()=>setOpen(!open)}><Plus size={15}/>{open?'Close form':'Add report'}</button></div></div>
    <p className="note">Add a field observation or public report. Saved in this browser; included when you export or send evidence to AI.</p>
    {open&&<form onSubmit={add} className="report-form"><div className="form-grid"><label>Location / landmark<input name="location" required maxLength={160} placeholder="e.g. road crossing upstream of Elfros"/></label><label>Original source URL<input name="sourceUrl" type="url" required maxLength={600} placeholder="https://…"/></label><label>Observed time · CST, if known<input name="observedAt" type="datetime-local"/></label><label>Publication time · CST, if verified<input name="publishedAt" type="datetime-local"/></label></div><label>What was observed?<textarea name="text" required maxLength={1500} rows={3} placeholder="Describe what you saw or what the source reports."/></label><label className="check-label"><input name="checked" type="checkbox"/>I checked the original source.</label>{error&&<p className="error" role="alert">{error}</p>}<button className="button" type="submit">Save report</button></form>}
    {observations.length===0?<div className="empty-evidence"><MessageSquare size={25}/><div><strong>No reports yet</strong><p>Add a location, time and source.</p></div></div>:<div className="report-list">{observations.map(o=><article key={o.id}><div className="panel-title"><strong>{o.location}</strong><button className="icon-button" aria-label={`Remove report ${o.location}`} onClick={()=>onChange(observations.filter(v=>v.id!==o.id))}><Trash2 size={14}/></button></div><p>{o.text}</p><p className="note">{o.verification==='source-checked'?'Source checked':'Unverified'} · observed {timeLabel(o.observedAt)} · published {timeLabel(o.publishedAt)} CST</p><a className="source-link" href={o.sourceUrl} target="_blank" rel="noreferrer">Original source <ExternalLink size={12}/></a></article>)}</div>}
  </section>;
}
