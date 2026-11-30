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
type Context = {at:string; platform:string; label:string; detail:string; url:string; scope?:string};
type Percentile = 80|90|95;
const percentiles:Percentile[] = [80,90,95];
type EarlierContext = Context & {minutesBeforeGauge:number};
type Scenario = {percentile:Percentile;thresholdM3s:number;crossings:Crossing[];earlierContext?:EarlierContext|null};
type Study = {
  id:string; name:string; startAt:string; endExclusive:string; replayHash:string; station:string;
  gaugeRelation:string; gaugeSourceUrl:string; socialCounts:{facebook:number;x:number};
  context:Context[]; priorRegionalContext?:Context|null; coverage:string; baseline:{validDays:number;expectedDays:number;years:number[];sourceUrl:string};
  sensitivity:Scenario[];
};
type Comparison = {
  schemaVersion:1; timezone:'America/Regina'; rule:{label:string;description:string;socialRule:string};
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
const replayLinks:Record<string,string> = {birch:'#birch-section',armley:'#armley-section'};

export function parseComparison(raw:unknown):Comparison|null {
  const d=raw as Comparison|null;
  if (!d || d.schemaVersion!==1 || d.timezone!=='America/Regina' || !d.rule ||
    ![d.rule.label,d.rule.description,d.rule.socialRule].every(text) ||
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
    for (const scenario of s.sensitivity) {
      if (!Number.isFinite(scenario.thresholdM3s) || !Array.isArray(scenario.crossings) || !scenario.crossings.length ||
        scenario.crossings.some(c=>!c || ![c.id,c.label,c.gaugeEvidence,c.socialEvidence].every(text) ||
        !validResult(c.gaugeStatus,c.gaugeAt) || !validResult(c.combinedStatus,c.combinedAt) ||
        (c.gainMinutes!==null && !Number.isFinite(c.gainMinutes)) ||
        (c.socialUrl!=null && !safePublicUrl(c.socialUrl)))) return null;
      const e=scenario.earlierContext;
      if (e && (!dated(e.at) || ![e.label,e.platform,e.detail].every(text) || !safePublicUrl(e.url) ||
        !Number.isFinite(e.minutesBeforeGauge) || e.minutesBeforeGauge<=0)) return null;
    }
    const events=s.priorRegionalContext?[...s.context,s.priorRegionalContext]:s.context;
    if (events.some(e=>!e || !dated(e.at) || ![e.platform,e.label,e.detail].every(text) ||
      !safePublicUrl(e.url))) return null;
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
  const results=data?.sites.map(site=>({site,scenario:site.sensitivity.find(s=>s.percentile===percentile)!}))??[];
  return <main className="birch-page comparison-page"><div className="birch-wrap">
    <nav className="birch-nav" aria-label="Map navigation"><a href="#"><ArrowLeft size={16}/> Railway map</a></nav>
    <header className="birch-title"><div><p className="birch-kicker">Spring 2026 · Saskatchewan CST</p>
      <h1>Birch Creek and Armley</h1>
      <p>This replay tests a proposed gauge watch against the spring floods. The app had no gauge alert configured at the time.</p>
    </div></header>
    {data ? <>
      <fieldset className="comparison-controls"><legend>Historical flow percentile</legend>
        {percentiles.map(p=><label key={p}><input type="radio" name="flow-percentile" checked={percentile===p}
          aria-label={p+'th percentile'} onChange={()=>setPercentile(p)}/>{p}th</label>)}
      </fieldset>
      <FirstFlags results={results}/>
      <section className="comparison-rule" aria-label="Replay rule"><h2>How a crossing earns a flag</h2>
        <p>{data.rule.description}</p><p>{data.rule.socialRule}</p>
        <p>Search coverage is partial. Gauge times mark observations, and post times mark publication. Historical app receipt and rail impact times are unknown.</p></section>
      <section aria-label="Evidence by study"><h2>Evidence by study</h2>
        <div className="comparison-studies">{results.map(r=><StudyEvidence key={r.site.id} {...r}/>)}</div>
      </section>
      <details className="birch-coverage"><summary>Sources and coverage</summary>
        {data.notes.map((note,i)=><p key={i}>{note}</p>)}
      </details>
    </> : <p role="status">{failed ? <>Comparison data unavailable. <button onClick={retry}>Retry comparison</button></> : 'Loading comparison…'}</p>}
  </div></main>;
}
