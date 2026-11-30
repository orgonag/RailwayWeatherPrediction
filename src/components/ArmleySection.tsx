import {useEffect, useMemo, useState} from 'react';
import {ArrowLeft, ArrowUpRight, Route} from 'lucide-react';
import {useDataFile} from '../lib/useDataFile';
import {fmt} from '../lib/presentation';
import ArmleyDrainageMap from './ArmleyDrainageMap';
import {
  DAY, HOUR, WEDNESDAY, THURSDAY, boundaryExplanation, catchment, displayTime, isCrossing, localMinute, parseDrainage, parseReplay, relation,
  type ArmleyReading, type ArmleyReplay,
} from './ArmleyData';
import './birch-section.css';
import './ArmleySection.css';

const MINUTE = 60_000;
const archiveDate=(release:string)=>new Date(release+'-01T12:00:00Z').toLocaleDateString('en-CA',{month:'long',year:'numeric',timeZone:'America/Regina'});
const studyUrl='https://github.com/orgonag/RailwayWeatherPrediction/blob/main/research/tisdale/armley-flood-study.md';

function ReplayClock({cutoff, archive, onChange}:{
  cutoff:number; archive:ArmleyReplay; onChange:(value:number)=>void;
}) {
  const start=Date.parse(archive.startAt);
  const end=Date.parse(archive.endExclusive)-MINUTE;
  const [playing,setPlaying]=useState(false);
  const [date,time]=localMinute(cutoff).split('T');
  function seek(value:number) {
    setPlaying(false);
    if (Number.isFinite(value)) onChange(Math.max(start, Math.min(end,value)));
  }
  useEffect(()=>{
    if (!playing) return;
    if (cutoff>=end) {setPlaying(false); return;}
    const nextPublications=archive.reports.flatMap(r=>[r.publishedAt,...(r.revisions??[]).map(v=>v.publishedAt)])
      .map(at=>Math.ceil(Date.parse(at)/MINUTE)*MINUTE).filter(at=>at>cutoff);
    const next=Math.min(cutoff+3*HOUR,end,...nextPublications);
    const timer=window.setTimeout(()=>onChange(next),800);
    return ()=>window.clearTimeout(timer);
  },[playing,cutoff,end,onChange,archive]);
  return <section className="birch-time armley-clock" aria-label="Replay clock">
    <div><p className="birch-kicker">Replay time · Saskatchewan</p><h2>{displayTime(cutoff)} <small>CST</small></h2></div>
    <div className="armley-clock-fields">
      <label>Date <input type="date" value={date} min={localMinute(start).slice(0,10)} max={localMinute(end).slice(0,10)}
        onChange={e=>seek(Date.parse(e.target.value+'T'+time+':00-06:00'))}/></label>
      <label>Time <input type="time" value={time} step="60" onChange={e=>seek(Date.parse(date+'T'+e.target.value+':00-06:00'))}/></label>
    </div>
    <input aria-label="Replay through Saskatchewan minute" aria-valuetext={displayTime(cutoff)+' CST'} type="range" min="0"
      max={(end-start)/MINUTE} step="1" value={(cutoff-start)/MINUTE} onChange={e=>seek(start+Number(e.target.value)*MINUTE)}/>
    <div className="birch-time-ends"><span>{displayTime(start)}</span><span>{displayTime(end)}</span></div>
    <div className="birch-jumps">
      <button onClick={()=>{if (cutoff>=end) onChange(start); setPlaying(!playing);}}>{playing?'Pause':'Play replay'}</button>
      <button aria-pressed={cutoff===WEDNESDAY} onClick={()=>seek(WEDNESDAY)}>Wed May 6 · 10 p.m.</button>
      <button aria-pressed={cutoff===THURSDAY} onClick={()=>seek(THURSDAY)}>Thu May 7 · noon</button>
    </div>
    <small>The presets are comparison times. The exact alert time is unknown.</small>
  </section>;
}

function WaterChart({readings}:{readings:ArmleyReading[]}) {
  const observed=readings.filter((r):r is ArmleyReading & {flow:number}=>r.flow!==null);
  if (!observed.length) return null;
  const from=Date.parse(observed[0].at);
  const to=Date.parse(observed[observed.length-1].at);
  const top=Math.max(50,Math.ceil(Math.max(...observed.map(r=>r.flow))/50)*50);
  const x=(t:number)=>34+(t-from)/Math.max(1,to-from)*320;
  const y=(v:number)=>80-v/top*70;
  const date=(at:number)=>new Date(at).toLocaleDateString('en-CA',{timeZone:'America/Regina',month:'short',day:'numeric'});
  let previous=-Infinity;
  const line=observed.map(r=>{
    const at=Date.parse(r.at);
    const command=at-previous>HOUR ? 'M' : 'L';
    previous=at;
    return command+x(at).toFixed(1)+' '+y(r.flow).toFixed(1);
  }).join(' ');
  const last=observed[observed.length-1];
  return <svg className="armley-chart" role="img" aria-label={'Hourly discharge through '+displayTime(to)+' CST, '+fmt(last.flow)+' cubic metres per second'} viewBox="0 0 366 101">
    {[0,top/2,top].map(tick=><g key={tick}><line x1="33" x2="355" y1={y(tick)} y2={y(tick)} stroke="#cedbd1"/>
      <text x="28" y={y(tick)+3} textAnchor="end">{tick}</text></g>)}
    <path d={line} stroke="#15756a" fill="none" strokeWidth="2.4" vectorEffect="non-scaling-stroke"/>
    <circle cx={x(to)} cy={y(last.flow)} r="3" fill="#15574e"/>
    <text x="34" y="96">{date(from)}</text>{from!==to && <text x="355" y="96" textAnchor="end">{date(to)}</text>}
  </svg>;
}

function RiverGauge({gauge,cutoff}:{gauge:ArmleyReplay['gauge']; cutoff:number}) {
  const rows=gauge.readings.filter(r=>Date.parse(r.at)<=cutoff).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const latest=rows.at(-1);
  const dayAgo=latest && rows.find(r=>Date.parse(r.at)===Date.parse(latest.at)-DAY);
  return <section className="birch-flow armley-flow" aria-label="Armley river gauge">
    <h3>Carrot River near Armley</h3>
    <div className="armley-readout"><span>Discharge</span><strong>{latest?.flow!=null?fmt(latest.flow)+' m³/s':'Unavailable'}</strong></div>
    <p>{latest?'Measured '+displayTime(latest.at)+' CST':'No gauge reading by this time'}
      {dayAgo?.flow!=null && <> · {fmt(dayAgo.flow)} m³/s 24 hours earlier</>}</p>
    <WaterChart readings={rows}/>
    <div className="armley-readout"><span>Water level</span><span>{latest?.level!=null ? fmt(latest.level,2)+' m' : 'Stage unavailable'}</span></div>
    <p className="armley-muted">{gauge.stageAvailability}</p>
    <a href={gauge.sourceUrl} target="_blank" rel="noreferrer">WSA provisional gauge archive ↗</a>
  </section>;
}

export default function ArmleySection({initialBridgeId}:{initialBridgeId?:string}={}) {
  const geometry=useDataFile('armley-section-drainage.geojson',parseDrainage);
  const archive=useDataFile('armley-replay.json',parseReplay);
  const [selectedId,setSelectedId]=useState(initialBridgeId??'B1');
  const [cutoff,setCutoff]=useState(WEDNESDAY);
  const crossings=useMemo(()=>geometry.data?.features.filter(isCrossing).sort((a,b)=>a.properties.estimatedMp-b.properties.estimatedMp)??[],[geometry.data]);
  const selected=crossings.find(f=>f.properties.bridgeId===selectedId)??crossings[0];
  const p=selected?.properties;
  const polygon=catchment(geometry.data,selected);
  const tolerance=geometry.data?.drainage.edgeToleranceM;
  const reports=useMemo(()=>archive.data?.reports.filter(r=>Date.parse(r.publishedAt)<=cutoff)
    .sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt))??[],[archive.data,cutoff]);
  const tags=reports.map(r=>relation(r,polygon?.geometry,tolerance));
  const inside=tags.filter(tag=>tag==='Inside modelled drainage').length;
  const near=tags.filter(tag=>tag==='Near the drainage boundary').length;
  const firstNear=tags.indexOf('Near the drainage boundary');
  const boundaryNote=geometry.data && firstNear>=0 ? boundaryExplanation(reports[firstNear],geometry.data,crossings) : '';
  const publications=(['social','bulletin','news'] as const).map(kind=>{
    const count=reports.filter(r=>r.kind===kind).length;
    const unit={social:'social post',bulletin:'agency bulletin',news:'news article'}[kind];
    return count+' '+unit+(count===1?'':'s');
  });

  return <main className="birch-page armley-page"><div className="birch-wrap">
    <nav className="birch-nav"><a href="#washout-studies"><ArrowLeft size={16}/> Washout studies</a><a href="#map">Railway map</a>
      <a href="#compare-crossings">Section inspection watches <ArrowUpRight size={14}/></a>
      <a href="#birch-week">Elfros week replay <ArrowUpRight size={14}/></a></nav>
    <header className="birch-title"><div><p className="birch-kicker"><Route size={16}/> Tisdale Subdivision · spring 2026</p>
      <h1>Armley bridge replay</h1><p>Four mapped crossings lie in the study area. The three affected bridges have yet to be identified.</p></div></header>
    {archive.data ? <ReplayClock archive={archive.data} cutoff={cutoff} onChange={setCutoff}/>
      : <p role="status">{archive.failed ? <>Replay archive unavailable. <button onClick={archive.retry}>Retry replay</button></> : 'Loading replay…'}</p>}
    <div className="birch-grid armley-grid"><div className="birch-geography armley-geography">
      {geometry.data && selected && p ? <>
        <div className="armley-bridge-select" role="group" aria-label="Choose a bridge">
          {crossings.map(f=><button key={f.properties.bridgeId} aria-pressed={f===selected}
            aria-label={f.properties.bridgeId+' · calculated mile '+fmt(f.properties.estimatedMp,2)}
            onClick={()=>setSelectedId(f.properties.bridgeId)}><strong>{f.properties.bridgeId}</strong>
            <span>MP {fmt(f.properties.estimatedMp,2)}</span></button>)}
        </div>
        <ArmleyDrainageMap data={geometry.data} selected={selected} reports={reports} onSelect={setSelectedId}/>
        <h2 className="armley-bridge-title">{p.bridgeId} · calculated mile {fmt(p.estimatedMp,2)}</h2>
        {polygon && p.areaKm2!=null ? <p className="birch-map-facts"><strong>{fmt(p.areaKm2,p.areaKm2<100?2:1)} km²</strong> of modelled upstream drainage{geometry.data.drainage.modelRelease && <> · {archiveDate(geometry.data.drainage.modelRelease)} terrain model</>}</p>
          : <p className="birch-map-facts"><strong>Drainage unresolved</strong></p>}
        <p className="armley-bridge-note">{p.note}</p>
        <details className="birch-coverage"><summary>Drainage method and sources</summary>
          <p>{geometry.data.drainage.method}</p>
          {[geometry.data.drainage.limitations].flat().map(note=><p key={note}>{note}</p>)}
          <p>MP labels use calculated railway mileage. Outlines show the terrain model available for this reconstruction.</p>
          {geometry.data.drainage.sources.map(s=><p key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.name} ↗</a> {s.license}</p>)}
        </details>
      </> : <div className="birch-placeholder" role="status">{geometry.failed ? <>Drainage map unavailable. <button onClick={geometry.retry}>Retry map</button></> : 'Loading drainage…'}</div>}
    </div><section className="birch-evidence">
      {archive.data && <>
        <RiverGauge gauge={archive.data.gauge} cutoff={cutoff}/>
        <div className={'birch-result'+(inside?' upstream':near?' area':'')}><p className="birch-kicker">{p?.bridgeId??'Bridge'} · reports by this time</p>
          <h2>{inside ? 'Upstream report to review' : near ? 'Road report near drainage boundary' : 'No confirmed bridge impact'}</h2>
          {boundaryNote && <p>{boundaryNote}</p>}
          {polygon && Number.isFinite(tolerance) && <p>{inside} reported {inside===1?'site':'sites'} inside modelled drainage{near>0?' · '+near+' near its boundary':''}.</p>}
          <p>The gauge measures the Carrot River. Flow and depth at each bridge are unknown.</p>
        </div>
        <h3>Public sources <span className="armley-count">{reports.length}</span></h3>
        {reports.length>0 && <><p className="armley-source-counts">{publications.join(' · ')}</p>
          <p className="armley-muted">Sources can describe the same event. Local and regional labels indicate reports without a mapped site.</p></>}
        {reports.length===0 && <p>No dated source in the archive by this time.</p>}
        {reports.map((r,i)=>{
          const revision=r.revisions?.filter(v=>Date.parse(v.publishedAt)<=cutoff)
            .sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt))[0];
          return <article className="birch-post" key={r.id}><div><strong>{r.title}</strong>
          <span className="birch-route">{tags[i]}</span></div>
          <small>{r.sourceLabel} · Published {displayTime(r.publishedAt)} CST</small>
          {r.observedAt && <p>Observed {displayTime(r.observedAt)} CST.</p>}
          {revision && <small>Updated {displayTime(revision.publishedAt)} CST</small>}
          <p>{revision?.summary??r.summary}</p>
          {r.scene && <p className="armley-muted">Mapped site · {r.location}. {r.scene.method}</p>}
          <a href={r.sourceUrl} target="_blank" rel="noreferrer">Original {r.kind==='social'?'post':r.kind==='news'?'article':'bulletin'} ↗</a>
        </article>;})}
        <details className="birch-coverage"><summary>Publication times and coverage</summary>
          <p>Gauge values appear at measurement time. Updated bulletins change when their revision becomes public.</p>
          {archive.data.notes.map(note=><p key={note}>{note}</p>)}
          <a href={studyUrl} target="_blank" rel="noreferrer">Read the retrospective study ↗</a>
        </details>
      </>}
    </section></div>
  </div></main>;
}
