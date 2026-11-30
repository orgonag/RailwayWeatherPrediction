import {Fragment, useState} from 'react';
import {ArrowLeft, ArrowUpRight, ChevronDown} from 'lucide-react';
import {useDataFile} from '../lib/useDataFile';
import {timeLabel} from '../lib/presentation';
import {safePublicUrl} from '../map/birch-section';
import './birch-section.css';
import './CrossingComparison.css';

type Status = 'flagged'|'active-at-start'|'no-flag'|'unresolved'|'incomplete';
type Crossing = {
  id:string; label:string; gaugeStatus:Status; gaugeAt:string|null; combinedStatus:Status; combinedAt:string|null;
  gainMinutes:number|null; gaugeEvidence:string; socialEvidence:string; socialUrl?:string|null;
};
type Context = {at:string; platform:string; label:string; detail:string; url:string; scope?:string; timeBasis?:'public-by';confirmationUrl?:string};
type Percentile = 80|90|95;
const percentiles:Percentile[] = [80,90,95];
type EarlierContext = Context & {minutesBeforeGauge:number};
type SectionEvent = Context & {
  id:string; kind:'outlook'|'advisory'|'local'|'refinement'; affected:string[]; footprint:string; watch:boolean;
};
type SectionWatch = {
  label:string; scope:string; events:SectionEvent[]; firstPublic:SectionEvent|null; firstRegional:SectionEvent|null;
  firstLocal:SectionEvent|null; firstSocial:SectionEvent|null; firstLocalWater?:SectionEvent|null;
};
type SectionTiming = {
  gaugeStatus:Status; gaugeAt:string|null; combinedStatus:Status; combinedAt:string|null;
  combinedSource:'gauge'|'public'|'both'|null; gainMinutes:number|null;
};
type Scenario = {percentile:Percentile;thresholdM3s:number;crossings:Crossing[];earlierContext?:EarlierContext|null;sectionWatch?:SectionTiming};
type Study = {
  id:string; name:string; startAt:string; endExclusive:string; replayHash:string; station:string;
  gaugeRelation:string; gaugeSourceUrl:string; socialCounts:{facebook:number;x:number};
  context:Context[]; priorRegionalContext?:Context|null; priorRegionalContexts?:Context[];
  coverage:string; baseline:{validDays:number;expectedDays:number;years:number[];sourceUrl:string};
  sensitivity:Scenario[]; sectionWatch?:SectionWatch;
};
type Comparison = {
  schemaVersion:1; timezone:'America/Regina'; rule:{label:string;description:string;socialRule:string;sectionRule?:string};
  notes:string[]; sites:Study[];
};

const dated = (s:unknown) => typeof s==='string' && Number.isFinite(Date.parse(s));
const text = (s:unknown) => typeof s==='string';
const count = (n:number) => Number.isInteger(n) && n>=0;
const hasTime = (status:Status) => status==='flagged' || status==='active-at-start';
function validResult(status:Status, at:string|null) {
  if (status==='incomplete') return at===null || dated(at);
  return hasTime(status) ? dated(at) : ['no-flag','unresolved'].includes(status) && at===null;
}
function validSectionEvent(e:SectionEvent) {
  return !!e && [e.id,e.label,e.platform,e.footprint,e.detail].every(text) && dated(e.at) && safePublicUrl(e.url)
    && ['outlook','advisory','local','refinement'].includes(e.kind) && typeof e.watch==='boolean'
    && Array.isArray(e.affected) && e.affected.every(text);
}
const replayLinks:Record<string,string> = {birch:'#birch-section',armley:'#armley-section'};

export function parseComparison(raw:unknown):Comparison|null {
  const d=raw as Comparison|null;
  if (!d || d.schemaVersion!==1 || d.timezone!=='America/Regina' || !d.rule ||
    ![d.rule.label,d.rule.description,d.rule.socialRule].every(text) || (d.rule.sectionRule!==undefined && !text(d.rule.sectionRule)) ||
    !Array.isArray(d.notes) || !d.notes.every(text) || !Array.isArray(d.sites) || d.sites.length!==2) return null;
  for (const s of d.sites) {
    if (!s || !Object.hasOwn(replayLinks,s.id) || s.replayHash!==replayLinks[s.id] || !dated(s.startAt) ||
      !dated(s.endExclusive) || Date.parse(s.startAt)>=Date.parse(s.endExclusive) ||
      ![s.name,s.station,s.gaugeRelation].every(text) || !safePublicUrl(s.gaugeSourceUrl) ||
      !s.socialCounts || !count(s.socialCounts.facebook) || !count(s.socialCounts.x) ||
      !Array.isArray(s.context)) return null;
    if (!text(s.coverage) || !s.baseline || !safePublicUrl(s.baseline.sourceUrl) ||
      !count(s.baseline.validDays) || !count(s.baseline.expectedDays) || !Array.isArray(s.baseline.years) ||
      !s.baseline.years.length || !s.baseline.years.every(Number.isInteger) || !Array.isArray(s.sensitivity) ||
      s.sensitivity.length!==percentiles.length || !percentiles.every(p=>s.sensitivity.some(sc=>sc?.percentile===p))) return null;
    const section=s.sectionWatch;
    if (section!==undefined && (!section || !text(section.label) || !text(section.scope) || !Array.isArray(section.events) ||
      !section.events.every(validSectionEvent) || ![section.firstPublic,section.firstRegional,section.firstLocal,section.firstSocial]
        .every(e=>e===null || validSectionEvent(e)) ||
      (section.firstLocalWater!=null && !validSectionEvent(section.firstLocalWater)))) return null;
    for (const scenario of s.sensitivity) {
      if (!Number.isFinite(scenario.thresholdM3s) || !Array.isArray(scenario.crossings) || !scenario.crossings.length ||
        scenario.crossings.some(c=>!c || ![c.id,c.label,c.gaugeEvidence,c.socialEvidence].every(text) ||
        !validResult(c.gaugeStatus,c.gaugeAt) || !validResult(c.combinedStatus,c.combinedAt) ||
        (c.gainMinutes!==null && !Number.isFinite(c.gainMinutes)) ||
        (c.socialUrl!=null && !safePublicUrl(c.socialUrl)))) return null;
      const watch=scenario.sectionWatch;
      if (section && (!watch || !validResult(watch.gaugeStatus,watch.gaugeAt) || !validResult(watch.combinedStatus,watch.combinedAt) ||
        ![null,'gauge','public','both'].includes(watch.combinedSource) || (watch.gainMinutes!==null && !Number.isFinite(watch.gainMinutes)))) return null;
      const e=scenario.earlierContext;
      if (e && (!dated(e.at) || ![e.label,e.platform,e.detail].every(text) || !safePublicUrl(e.url) ||
        !Number.isFinite(e.minutesBeforeGauge) || e.minutesBeforeGauge<=0)) return null;
    }
    if (s.priorRegionalContexts!==undefined && !Array.isArray(s.priorRegionalContexts)) return null;
    const events=[...s.context,...(s.priorRegionalContexts??[]),...(s.priorRegionalContext?[s.priorRegionalContext]:[])];
    if (events.some(e=>!e || !dated(e.at) || ![e.platform,e.label,e.detail].every(text) ||
      !safePublicUrl(e.url) || (e.confirmationUrl!==undefined && !safePublicUrl(e.confirmationUrl)))) return null;
  }
  return new Set(d.sites.map(s=>s.id)).size===2 ? d : null;
}

function flagTime(status:Status,at:string|null) {
  if (hasTime(status) && at) return <span>{status==='active-at-start' && 'Active by '}<time dateTime={at}>{timeLabel(at)}</time></span>;
  if (status==='incomplete' && at) return <span>Observed by <time dateTime={at}>{timeLabel(at)}</time> · earlier data incomplete</span>;
  return {'unresolved':'Drainage unresolved','no-flag':'No flag in window','incomplete':'Insufficient readings'}[status as 'unresolved'|'no-flag'|'incomplete'];
}
function duration(minutes:number) {
  const total=Math.round(Math.abs(minutes)), days=Math.floor(total/1440);
  const hours=Math.floor(total%1440/60), rest=total%60;
  return [days && days+' d',hours && hours+' h',rest && rest+' min'].filter(Boolean).join(' ') || '0 min';
}
function difference(minutes:number|null) {
  if (minutes===null) return 'Unknown';
  return duration(minutes)+(minutes>0?' earlier':minutes<0?' later':'');
}
const dateFormat = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Regina',month:'short',day:'numeric'});
function dateRange(study:Study) {
  return dateFormat.formatRange(new Date(study.startAt),new Date(Date.parse(study.endExclusive)-1));
}

type Result = {site:Study;scenario:Scenario};
function EventTime({item}:{item:SectionEvent}) {
  return <time dateTime={item.at}>{timeLabel(item.at)}</time>;
}
function EventSource({item}:{item:SectionEvent}) {
  return <a href={item.url} target="_blank" rel="noreferrer">{item.label} ↗</a>;
}
function SocialTime({event,timing}:{event:SectionEvent|null;timing:SectionTiming}) {
  if (!event) return <>No qualifying post</>;
  const minutes=timing.gaugeAt && timing.gaugeStatus==='flagged'
    ? Math.round((Date.parse(timing.gaugeAt)-Date.parse(event.at))/60000) : null;
  return <><a href={event.url} target="_blank" rel="noreferrer" aria-label={event.platform+' · '+event.label}><EventTime item={event}/></a>
    <small>{event.platform}{minutes!==null && (minutes===0?' · Same time as gauge':' · '+duration(minutes)+(minutes>0?' before gauge':' after gauge'))}</small></>;
}
function SectionResults({site,scenario}:Result) {
  const watch=site.sectionWatch, timing=scenario.sectionWatch;
  if (!watch || !timing) return <p>{site.name} section evidence is unavailable in this archive.</p>;
  const first=watch.firstPublic;
  const local=watch.firstLocalWater===undefined ? watch.firstLocal : watch.firstLocalWater;
  const earlierDisruption=watch.firstLocal && watch.firstLocal.id!==local?.id ? watch.firstLocal : null;
  const beforeWindow=site.priorRegionalContexts??(site.priorRegionalContext?[site.priorRegionalContext]:[]);
  const outlook=watch.firstRegional?.kind==='outlook' && !watch.firstRegional.watch ? watch.firstRegional : null;
  const kinds={outlook:'Regional outlook',advisory:'Advisory',local:'Local report',refinement:'Location update'};
  const sectionName=watch.label.startsWith(site.name+' · ') ? watch.label.slice(site.name.length+3) : watch.label;
  return <article className="inspection-card" aria-label={site.name+' inspection watch'}>
    <header><div><h3>{site.name}</h3><p>{sectionName} · {dateRange(site)}</p></div><a href={site.replayHash} aria-label={'Open '+site.name+' replay map'}>Map <ArrowUpRight size={14}/></a></header>
    <div className="inspection-first">
      <h4>First watch without a gauge in the study window</h4>
      {first ? <><strong><EventTime item={first}/></strong><p>{first.footprint}</p>
        <p className="inspection-source">{first.platform} · <EventSource item={first}/></p></>
        : <p>No qualifying public report found in the study window.</p>}
    </div>
    <dl className="inspection-clocks">
      <div><dt>Facebook and X only</dt><dd><SocialTime event={watch.firstSocial} timing={timing}/></dd></div>
      <div><dt>Gauge only</dt><dd>{flagTime(timing.gaugeStatus,timing.gaugeAt)}</dd></div>
      <div><dt>Gauge and public reports</dt><dd>{flagTime(timing.combinedStatus,timing.combinedAt)}</dd></div>
      <div><dt>Time gained by adding public reports</dt><dd>{difference(timing.gainMinutes)}</dd></div>
    </dl>
    {beforeWindow.length>0 && <div className="inspection-outlook"><h4>Regional warnings before this study</h4>
      {beforeWindow.map(e=><p key={e.at+e.url}><strong>{e.timeBasis==='public-by' && 'By '}<time dateTime={e.at}>{timeLabel(e.at)}</time></strong> · {e.detail}{' '}
        <a href={e.url} target="_blank" rel="noreferrer">{e.label} ↗</a>{e.confirmationUrl && <> · <a href={e.confirmationUrl} target="_blank" rel="noreferrer">Contemporary report ↗</a></>}</p>)}
    </div>}
    <div className="inspection-local"><h4>{watch.firstLocalWater===undefined?'First local report':'First local water report'}</h4>
      {local ? <><p><strong><EventTime item={local}/></strong> · {local.platform}</p><p>{local.detail}</p>
        <p>{local.footprint}</p><EventSource item={local}/></> : <p>No local {watch.firstLocalWater!==undefined && 'water '}report found in the study window.</p>}
    </div>
    {earlierDisruption && <div className="inspection-outlook"><strong>{local?'Earlier local disruption':'Local disruption'}</strong> · <EventTime item={earlierDisruption}/>
      <p>{earlierDisruption.footprint} <EventSource item={earlierDisruption}/></p></div>}
    {outlook && <p className="inspection-outlook"><strong>Earlier regional heads-up</strong> · <EventTime item={outlook}/>.{' '}<EventSource item={outlook}/></p>}
    <details className="inspection-timeline"><summary>Section evidence and locations</summary>
      <p>{dateRange(site)} · {watch.scope}</p>
      <p>{site.socialCounts.facebook} Facebook {site.socialCounts.facebook===1?'post':'posts'} and {site.socialCounts.x} X {site.socialCounts.x===1?'post':'posts'} reviewed.</p>
      <ol>{[...watch.events].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).map(e=><li key={e.id}>
        <small><EventTime item={e}/> · {kinds[e.kind]} · {e.platform}</small><strong>{e.label}</strong>
        <p>{e.detail}</p><p>{e.footprint}</p>
        {e.affected.length>0 && <p>Inspection area · {e.affected.join(', ')}</p>}
        <a href={e.url} target="_blank" rel="noreferrer">View source ↗</a>
      </li>)}</ol>
      <p>{site.gaugeRelation} The {scenario.percentile}th-percentile gauge threshold is {scenario.thresholdM3s.toLocaleString('en-CA',{maximumFractionDigits:3})} m³/s.</p>
      <p>{site.coverage} <a href={site.gaugeSourceUrl} target="_blank" rel="noreferrer">Gauge source ↗</a></p>
    </details>
  </article>;
}

function FirstFlags({results}:{results:Result[]}) {
  const [open,setOpen]=useState<string|null>(null);
  const all=results.flatMap(r=>r.scenario.crossings);
  const compared=all.filter(c=>c.gainMinutes!==null);
  const earlier=compared.filter(c=>c.gainMinutes!>0).length;
  const socialOnly=all.filter(c=>c.gaugeStatus==='no-flag' && c.combinedStatus==='flagged').length;
  return <section aria-labelledby="comparison-flags">
    <h2 id="comparison-flags">First flags by crossing</h2>
    <p className="comparison-outcome">{compared.length>0
      ? earlier ? 'Facebook and X advanced '+earlier+' of '+compared.length+' comparable crossing flags.'
        : 'The reviewed posts advanced none of the '+compared.length+' comparable crossing flags.'
      : 'The recorded evidence does not establish a timing gain for any crossing.'}
      {socialOnly>0 && ' Social evidence alone flagged '+socialOnly+' additional crossing'+(socialOnly===1?'.':'s.')}</p>
    {results.map(({site,scenario})=>{
      const e=scenario.earlierContext;
      if (!e) return null;
      const scope=e.scope??site.context.find(item=>item.url===e.url)?.scope??'Area context';
      return <aside className="comparison-context" key={site.id} aria-label={site.name+' earlier area context'}>
        <small>{site.name} · {scope}</small>
        <p><strong>{duration(e.minutesBeforeGauge)} before the gauge flag</strong> · <time dateTime={e.at}>{timeLabel(e.at)}</time> CST</p>
        <p>{e.detail} This report lacked a verified location in the crossing’s drainage. <a href={e.url} target="_blank" rel="noreferrer">{e.label} ↗</a></p>
      </aside>;
    })}
    <table className="comparison-table" aria-label="First flags by crossing, Saskatchewan time">
      <thead><tr>{['Crossing','Gauge alone','Gauge + Facebook and X','Time gained'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
      {results.map(({site:s,scenario})=><tbody key={s.id}><tr className="comparison-group"><th scope="rowgroup" colSpan={4}>
        {s.name} · {scenario.thresholdM3s.toLocaleString('en-CA',{maximumFractionDigits:3})} m³/s<span>{s.gaugeRelation}</span></th></tr>{scenario.crossings.map(c=>{
        const key=s.id+'-'+c.id;
        return <Fragment key={key}><tr className="comparison-row">
          <th scope="row"><button type="button" className="comparison-row-toggle" aria-expanded={open===key}
            aria-label={(open===key?'Hide':'Show')+' evidence for '+c.label} onClick={()=>setOpen(open===key?null:key)}>
            {c.label}<ChevronDown size={15} aria-hidden="true"/></button></th>
          <td data-label="Gauge alone">{flagTime(c.gaugeStatus,c.gaugeAt)}</td>
          <td data-label="Gauge + Facebook and X">{flagTime(c.combinedStatus,c.combinedAt)}</td>
          <td data-label="Time gained" className={c.gainMinutes!==null && c.gainMinutes>0?'comparison-gain':''}>{difference(c.gainMinutes)}</td>
        </tr>{open===key && <tr className="comparison-detail"><td colSpan={4}>
          <dl><dt>Gauge evidence</dt><dd>{c.gaugeEvidence} <a href={s.gaugeSourceUrl} target="_blank" rel="noreferrer">Gauge source ↗</a></dd>
            <dt>Facebook and X evidence</dt><dd>{c.socialEvidence} {c.socialUrl && <a href={c.socialUrl} target="_blank" rel="noreferrer">Original post ↗</a>}</dd></dl>
          <a href={s.id==='armley'?s.replayHash+'/'+encodeURIComponent(c.id):s.replayHash}>Open the crossing replay ↗</a>
        </td></tr>}</Fragment>;
      })}</tbody>)}
    </table>
  </section>;
}

function StudyEvidence({site:s,scenario}:Result) {
  const gauge=scenario.crossings.find(c=>hasTime(c.gaugeStatus) && c.gaugeAt);
  const events:Context[]=[...s.context];
  if (gauge?.gaugeAt) events.push({at:gauge.gaugeAt, platform:'Gauge', label:gauge.gaugeStatus==='active-at-start'?'Gauge flag already active':'First gauge flag',
    detail:gauge.gaugeEvidence, url:s.gaugeSourceUrl});
  events.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const firstLocal=events.find(e=>(e.scope==='Municipal context' || e.scope==='Local report') && (e.platform==='Facebook' || e.platform==='X'));
  return <section className="comparison-study" aria-labelledby={'comparison-'+s.id}>
    <header><h3 id={'comparison-'+s.id}>{s.name}</h3><a href={s.replayHash}>Replay <ArrowUpRight size={14}/></a></header>
    <p className="comparison-dates">{dateRange(s)} · {s.station}</p>
    <p>{s.socialCounts.facebook} Facebook {s.socialCounts.facebook===1?'post':'posts'} · {s.socialCounts.x} X {s.socialCounts.x===1?'post':'posts'} reviewed</p>
    {firstLocal && <p className="comparison-local"><strong>First local or municipal post</strong> · <time dateTime={firstLocal.at}>{timeLabel(firstLocal.at)}</time> CST.
      {' '}<a href={firstLocal.url} target="_blank" rel="noreferrer">{firstLocal.label} ↗</a></p>}
    <details><summary>View dated evidence</summary>
      <p>{s.coverage}</p>
      <p>{s.baseline.validDays} of {s.baseline.expectedDays} historical daily means used, {Math.min(...s.baseline.years)}–{Math.max(...s.baseline.years)}. <a href={s.baseline.sourceUrl} target="_blank" rel="noreferrer">Baseline source ↗</a></p>
      {s.priorRegionalContext && <p className="comparison-prior"><strong>Before this study</strong> · <time dateTime={s.priorRegionalContext.at}>{timeLabel(s.priorRegionalContext.at)}</time> CST.
        {' '+s.priorRegionalContext.detail} <a href={s.priorRegionalContext.url} target="_blank" rel="noreferrer">{s.priorRegionalContext.label} ↗</a></p>}
      {events.length ? <ol>{events.map((e,i)=><li key={e.at+e.url+i}>
        <small><time dateTime={e.at}>{timeLabel(e.at)}</time> CST · {e.platform}{e.scope && ' · '+e.scope}</small>
        <strong>{e.label}</strong><p>{e.detail}</p>
        <a href={e.url} target="_blank" rel="noreferrer">View source ↗</a>
      </li>)}</ol> : <p>No dated evidence in this archive.</p>}
    </details>
  </section>;
}

export default function CrossingComparison() {
  const {data,failed,retry}=useDataFile('crossing-comparison.json',parseComparison);
  const [percentile,setPercentile]=useState<Percentile>(90);
  const [view,setView]=useState<'section'|'crossing'>('section');
  const results=data?.sites.map(site=>({site,scenario:site.sensitivity.find(s=>s.percentile===percentile)!}))??[];
  const hasSections=results.some(r=>r.site.sectionWatch);
  const sectionView=hasSections && view==='section';
  return <main className="birch-page comparison-page"><div className="birch-wrap">
    <nav className="birch-nav" aria-label="Map navigation"><a href="#washout-studies"><ArrowLeft size={16}/> Washout studies</a><a href="#map">Railway map</a></nav>
    <header className="birch-title"><div><p className="birch-kicker">Spring 2026 · Saskatchewan CST</p>
      <h1>Birch Creek and Armley</h1>
      <p>When did public reports and river flows first give a reason to inspect each track section?</p>
    </div></header>
    {data ? <>
      {hasSections && <div className="inspection-view birch-tabs" role="group" aria-label="Inspection scope">
        <button type="button" aria-pressed={view==='section'} onClick={()=>setView('section')}>Track sections</button>
        <button type="button" aria-pressed={view==='crossing'} onClick={()=>setView('crossing')}>Specific crossings</button>
      </div>}
      <fieldset className="comparison-controls"><legend>Historical flow percentile</legend>
        {percentiles.map(p=><label key={p}><input type="radio" name="flow-percentile" checked={percentile===p}
          aria-label={p+'th percentile'} onChange={()=>setPercentile(p)}/>{p}th</label>)}
      </fieldset>
      {sectionView ? <section aria-labelledby="inspection-watches">
        <h2 id="inspection-watches">Inspection watches by section</h2>
        <p className="comparison-outcome">A near-term advisory covering the drainage area or a local report of flooding can prompt a section inspection. A broad seasonal outlook provides an earlier heads-up.</p>
        <div className="inspection-studies">{results.map(r=><SectionResults key={r.site.id} {...r}/>)}</div>
        <p className="inspection-coverage">Search coverage is partial. Times show when reports became public or gauges recorded a reading. Actual alert delivery, inspections and rail impact times are unknown.</p>
      </section> : <><FirstFlags results={results}/>
      <section className="comparison-rule" aria-label="Replay rule"><h2>How a crossing earns a flag</h2>
        <p>{data.rule.description}</p><p>{data.rule.socialRule}</p>
        <p>Search coverage is partial. Gauge times mark observations, and post times mark publication. Historical app receipt and rail impact times are unknown.</p></section>
      <section aria-label="Evidence by study"><h2>Evidence by study</h2>
        <div className="comparison-studies">{results.map(r=><StudyEvidence key={r.site.id} {...r}/>)}</div>
      </section>
      </>}
      <details className="birch-coverage"><summary>Sources and coverage</summary>
        {sectionView && <>{data.rule.sectionRule && <p>{data.rule.sectionRule}</p>}<p>{data.rule.description}</p></>}
        {data.notes.map((note,i)=><p key={i}>{note}</p>)}
      </details>
    </> : <p role="status">{failed ? <>Comparison data unavailable. <button onClick={retry}>Retry comparison</button></> : 'Loading comparison…'}</p>}
  </div></main>;
}
