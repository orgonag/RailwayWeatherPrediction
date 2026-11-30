import {useState} from 'react';
import {ArrowDown, ArrowRight, ArrowUpRight, GitCompareArrows, MapPin} from 'lucide-react';
import AIBrief from './AIBrief';
import {parseComparison} from './CrossingComparison';
import {useDataFile} from '../lib/useDataFile';
import {timeLabel} from '../lib/presentation';
import './WashoutStudies.css';

const studies = [
  {id:'birch', name:'Birch Creek', place:'Elfros', dates:'April 15–21', hash:'#birch-section',
    description:'Follow the road flooding reported in the RM of Elfros and the water draining toward one rail crossing.'},
  {id:'armley', name:'Armley', place:'North of Tisdale', dates:'April 28–May 7', hash:'#armley-section',
    description:'Trace the Highway 335 washout and rising Carrot River through the drainage areas around four bridge candidates.'},
] as const;

type CaseId = typeof studies[number]['id'];
type ExampleSource = 'municipal'|'agency';

function SocialExample() {
  const archive = useDataFile('crossing-comparison.json',parseComparison);
  const [caseId,setCaseId] = useState<CaseId>('birch');
  const [source,setSource] = useState<ExampleSource>('municipal');
  const site = archive.data?.sites.find(s=>s.id===caseId);
  const watch = site?.sectionWatch;
  const report = source==='municipal'
    ? (watch?.firstLocalWater?.platform==='Facebook' ? watch.firstLocalWater : null)
    : watch?.events.find(event=>event.kind==='advisory' && event.platform==='X' && event.watch);
  const evidence = site && report ? {
    generatedAt:report.at,
    study:site.name,
    use:'Historical social-warning illustration using one source as of its publication time.',
    report:{id:report.id, sourceUrl:report.url, platform:report.platform, publishedAt:report.at,
      eventAt:null, sourceLabel:report.label, reviewedSummary:report.detail},
    drainageReview:{footprint:report.footprint, affectedSections:report.affected,
      reviewQuestion:'Does the reported water hazard give a reason to inspect this track section?'},
    limits:'The geographic match is retrospective. The time of any railway impact, receipt or inspection is unknown.',
  } : null;

  return <section className="study-example" aria-labelledby="social-example-title">
    <header><h2 id="social-example-title" tabIndex={-1}>AI social-warning prototype</h2>
      <p>Follow a reviewed post from its publication to the section of track it could flag for inspection.</p></header>
    <div className="study-example-controls">
      <div><label htmlFor="washout-case">Case</label><select id="washout-case" value={caseId} onChange={e=>setCaseId(e.target.value as CaseId)}>
        {studies.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </select></div>
      <div><label htmlFor="washout-source">Source</label><select id="washout-source" value={source} onChange={e=>setSource(e.target.value as ExampleSource)}>
        <option value="municipal">Municipal Facebook report</option><option value="agency">Agency advisory on X</option>
      </select></div>
    </div>
    {site && report && evidence ? <>
      <div className="study-report" aria-live="polite">
        <div className="study-source"><h3>Original post</h3><time dateTime={report.at}>{timeLabel(report.at)} CST</time>
          <p>{report.detail}</p><a href={report.url} target="_blank" rel="noreferrer">{report.label}<ArrowUpRight size={14} aria-hidden="true"/></a>
        </div>
        <div className="study-area"><h3>Drainage match</h3><p>{report.footprint}</p>
          <h3>Section to inspect</h3><strong>{report.affected.join(', ')}</strong>
        </div>
      </div>
      <details key={caseId+'-'+source} className="study-model"><summary>Try AI with this evidence</summary>
        <AIBrief context={evidence} archive/>
      </details>
    </> : <p role="status" className="study-status">{archive.failed ? <>Historical evidence unavailable. <button onClick={archive.retry}>Retry</button></>
      : archive.data ? 'No reviewed post of this type is available for this case.' : 'Loading the historical evidence…'}</p>}
  </section>;
}

export default function WashoutStudies() {
  return <main className="study-index">
    <header className="study-intro"><h1>Washout studies</h1>
      <p>Replay the spring 2026 floods and see when public reports and river gauges first gave the railway a reason to inspect.</p>
      <button className="study-jump" onClick={()=>document.getElementById('social-example-title')?.focus()}>Explore the AI example <ArrowDown size={14} aria-hidden="true"/></button>
    </header>
    <div className="study-cases">{studies.map(s=><article className="study-case" key={s.id}>
      <div className="study-case-body">
        <p className="study-dates">{s.dates}, 2026</p><h2>{s.name}</h2>
        <p className="study-place"><MapPin size={14} aria-hidden="true"/>{s.place}</p><p>{s.description}</p>
      </div>
      <img className="study-outline" src={import.meta.env.BASE_URL+'study-maps/'+s.id+'.png'}
        width="240" height="240" alt={'Modelled drainage upstream of the '+s.name+' track section'}/>
      <div className="study-case-links">
        <a href={s.hash}>Open {s.name} replay <ArrowRight size={16} aria-hidden="true"/></a>
        {s.id==='birch' && <a className="study-secondary" href="#birch-week">Browse the Elfros posts</a>}
      </div>
    </article>)}</div>
    <a className="study-compare" href="#compare-crossings"><GitCompareArrows aria-hidden="true" size={23}/>
      <span><strong>Compare inspection watches</strong><small>See whether public posts gave earlier warning than gauges for each section.</small></span>
      <ArrowRight aria-hidden="true" size={19}/></a>
    <SocialExample/>
    <details className="study-map-credit"><summary>Map sources</summary>
      <p>Drainage outlines derived from HydroSHEDS v2 by RailwayWeatherPrediction. Rail and streams use federal mapping.</p>
      <div><a href="https://www.hydrosheds.org/products/hydrosheds-v2" target="_blank" rel="noreferrer">HydroSHEDS v2</a>
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>
        <a href="https://open.canada.ca/en/open-government-licence-canada" target="_blank" rel="noreferrer">Open Government Licence – Canada</a></div>
    </details>
  </main>;
}
