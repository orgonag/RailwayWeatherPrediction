import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Route } from 'lucide-react';
import type { Feature } from 'geojson';
import { timeLabel } from '../lib/presentation';
import {
  ELFROS_AREA, SECTION_DAY, SECTION_HASH, SECTION_START, isAreaFeature, readAmplification, readDiscovery, reviewedBy, routeToBirch,
  routingLabels, readingsBy, safePublicUrl, sectionClock, validDrainage,
  type Archive, type Reading, type Routing,
} from '../map/birch-section';
import BirchDrainageMap from './BirchDrainageMap';
import SearchCoverage from './BirchSearchCoverage';
import './birch-section.css';

const base = import.meta.env.BASE_URL + 'data/';
const weekStart = SECTION_START - 6*SECTION_DAY;
const weekDates = Array.from({length:7}, (_,i)=>new Date(weekStart+i*SECTION_DAY).toLocaleDateString('en-CA',
  {timeZone:'America/Regina', month:'long',day:'numeric'}));
function useFile<T>(name: string, parse: (raw: unknown) => T | null, refresh = false) {
  const [result, setResult] = useState<{file: string; value: T | null; failed: boolean} | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(base + name, {signal:controller.signal, ...(refresh ? {cache:'no-cache' as const} : {})});
        if (!response.ok) throw Error('Unavailable');
        const value = parse(await response.json());
        if (!value) throw Error('Invalid data');
        if (!controller.signal.aborted) setResult({file:name, value, failed:false});
      } catch {
        if (!controller.signal.aborted) setResult(previous => ({file:name, value:previous?.file===name ? previous.value : null, failed:true}));
      }
    }
    void load();
    const timer = refresh ? window.setInterval(() => setAttempt(n => n+1), 900_000) : undefined;
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [name, parse, refresh, attempt]);
  return {data:result?.file === name ? result.value : null, failed:result?.file === name && result.failed,
    retry:() => setAttempt(n => n+1)};
}
const parseDrainage = (v: unknown) => validDrainage(v) ? v : null;
const parseArea = (v: unknown) => isAreaFeature(v) ? v as Feature : null;
const parseArchive = (v: unknown) => {
  const a = v as Archive | null;
  return a?.station === '05MA011' && a.date === '2026-04-21' && safePublicUrl(a.sourceUrl)
    && Array.isArray(a.readings) && a.readings.every(r => Number.isFinite(Date.parse(r.at)) && (r.flow === null || Number.isFinite(r.flow))) ? a : null;
};
const parseReplay = (v: unknown) => {
  const data = readDiscovery(v);
  return data && Date.parse(data.startAt) === SECTION_START && Date.parse(data.endExclusive) === SECTION_START+SECTION_DAY ? data : null;
};
const parseWeek = (v: unknown) => {
  const data = readDiscovery(v);
  return data && Date.parse(data.startAt) === weekStart && Date.parse(data.endExclusive) === SECTION_START+SECTION_DAY ? data : null;
};
const parseLive = (v: unknown) => readDiscovery((v as {discovery?:unknown} | null)?.discovery);
const searchFiles = {
  replay: ['birch-april21-search.json',parseReplay],
  week: ['birch-april15-21-search.json',parseWeek],
  latest: ['local-reports.json',parseLive],
} as const;

function FlowChart({readings, asOf}: {readings: Reading[]; asOf: number}) {
  const line = readings.filter(r => r.flow !== null);
  const top = Math.max(1,...line.map(r => r.flow!))*1.08;
  let last = -Infinity;
  const path = line.map(r => {
    const time = Date.parse(r.at);
    const command = time-last > 5*60_000 ? 'M' : 'L';
    last = time;
    return command+((time-SECTION_START)/SECTION_DAY*360).toFixed(2)+' '+(44-r.flow!/top*40).toFixed(2);
  }).join(' ');
  return <svg className="birch-spark" viewBox="0 0 360 48" preserveAspectRatio="none" role="img" aria-label={'Birch Creek discharge through '+sectionClock(asOf)+' CST'}>
    <path d="M0 45H360" stroke="#d8e1db" strokeWidth="1"/>
    <line x1={(asOf-SECTION_START)/SECTION_DAY*360} x2={(asOf-SECTION_START)/SECTION_DAY*360} y1="0" y2="45" stroke="#819c95" strokeDasharray="2 3"/>
    <path d={path} fill="none" stroke="#18766a" strokeWidth="2.4" vectorEffect="non-scaling-stroke"/>
  </svg>;
}

export default function BirchSection({mode}: {mode:keyof typeof searchFiles}) {
  const [minute,setMinute] = useState(1439);
  const [weekDay,setWeekDay] = useState(6);
  const [playing,setPlaying] = useState(false);
  const isReplay = mode === 'replay';
  const isWeek = mode === 'week';
  const isLive = mode === 'latest';
  const geometry = useFile('birch-section-drainage.geojson', parseDrainage);
  const municipality = useFile('birch-report-area.geojson', parseArea);
  const gauge = useFile('birch-april21-gauge.json', parseArchive);
  const amplification = useFile('birch-april21-amplification.json', readAmplification);
  const [searchFile,parseSearch] = searchFiles[mode];
  const search = useFile(searchFile, parseSearch, isLive);
  const cutoff = isReplay ? SECTION_START + minute*60_000 : isWeek ? weekStart+(weekDay+1)*SECTION_DAY-1 : Date.now();
  const start = isReplay ? SECTION_START : isWeek ? weekStart : cutoff-7*SECTION_DAY;
  const reports = useMemo(() => reviewedBy(search.data?.reviewed ?? [], start,cutoff), [search.data,start,cutoff]);
  const classes = reports.map(r => routeToBirch(r,geometry.data));
  const originals = new Set(reports.map(r => r.originalUrl)).size;
  const shares = isReplay ? (amplification.data?.shares ?? []).filter(s => Date.parse(s.publishedAt) <= cutoff) : [];
  const shareCount = shares.reduce((n,s) => n+s.count,0);
  const status: Routing | undefined = (['direct','upstream','area'] as const).find(key => classes.includes(key));
  const water = isReplay ? readingsBy(gauge.data?.readings??[],cutoff) : [];
  const latest = water.at(-1);
  const before = water.find(r => r.flow !== null);
  const noon = water.find(r => Date.parse(r.at) === SECTION_START + 12*3_600_000);
  const comparison = noon && latest && noon!==latest && noon.flow!==null ? noon : before;
  const withArea = reports.some((r,i) => classes[i]==='area' && r.areaId===ELFROS_AREA);
  const milestones = useMemo(() => {
    const publicationTimes = [
      ...(search.data?.reviewed ?? []).map(r => r.publishedAt),
      ...(amplification.data?.shares ?? []).filter(s => s.context).map(s => s.publishedAt),
    ];
    const minutes = publicationTimes.map(time => Math.ceil((Date.parse(time)-SECTION_START)/60000));
    return [...new Set([0,12*60,22*60+30,1439,...minutes])].filter(n=>n>=0 && n<=1439).sort((a,b)=>a-b);
  }, [search.data,amplification.data]);
  useEffect(() => {
    if (!isReplay) {setPlaying(false); return;}
    if (!playing) return;
    if (minute >= 1439) {setPlaying(false); return;}
    const next = Math.min(minute+30, milestones.find(n=>n>minute) ?? 1439, 1439);
    const timer = window.setTimeout(() => setMinute(next), 750);
    return () => clearTimeout(timer);
  }, [playing,isReplay,minute,milestones]);
  function seek(m: number) {setPlaying(false); setMinute(m);}
  return <main className="birch-page">
    <div className="birch-wrap"><nav className="birch-nav"><a href="#"><ArrowLeft size={16}/> Railway map</a>
      <a href="#birch-reports">Local feeds <ArrowUpRight size={14}/></a></nav>
      <header className="birch-title"><div><p className="birch-kicker"><Route size={16}/> Wynyard Subdivision · calculated miles 99–100</p>
        <h1>Birch Creek at Elfros</h1></div>
        <div className="birch-tabs" role="group" aria-label="Section time mode">
          <button aria-pressed={isWeek} onClick={()=>{window.location.hash='#birch-week';}}>April 15–21</button>
          <button aria-pressed={isReplay} onClick={()=>{window.location.hash=SECTION_HASH;}}>April 21 replay</button>
          <button aria-pressed={isLive} onClick={()=>{window.location.hash='#birch-latest';}}>Latest reports</button>
        </div>
      </header>
      <div className="birch-grid">
        <div className="birch-geography">
          {geometry.data ? <BirchDrainageMap data={geometry.data} area={municipality.data} areaVisible={withArea} reports={reports}/>
            : <div className="birch-placeholder">{geometry.failed ? <>Drainage map unavailable. <button onClick={geometry.retry}>Retry map</button></> : 'Loading the drainage map…'}</div>}
          {municipality.failed && withArea && <p>Municipal boundary unavailable. <button onClick={municipality.retry}>Retry boundary</button></p>}
          {geometry.data && <p className="birch-map-facts">
            <strong>{geometry.data.drainage.areaKm2 != null ? Math.round(geometry.data.drainage.areaKm2).toLocaleString()+' km²' : 'Area unavailable'}</strong> modelled drainage
            {geometry.data.drainage.upstreamReachCount != null && <> · {geometry.data.drainage.upstreamReachCount} mapped upstream reaches</>}
            {geometry.data.drainage.gaugeUpstreamM != null && <> · gauge about {Math.round(geometry.data.drainage.gaugeUpstreamM/10)*10} m upstream</>}
          </p>}
          {geometry.data && <details className="birch-coverage"><summary>How the crossing was mapped</summary>
            <p>{geometry.data.drainage.method}</p>
            {geometry.data.drainage.areaKm2 != null && <p>Modelled upstream area · {Math.round(geometry.data.drainage.areaKm2).toLocaleString()} km².</p>}
            <p>{[geometry.data.drainage.limitations].flat().join(' ')}</p>
            <p>Calculated miles 99–100 define this pilot section. The candidate structure is near calculated mile 99.6.</p>
            {geometry.data.drainage.sources?.map(s=>safePublicUrl(s.url) && <p key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.name}</a>
              {s.license && <> · {safePublicUrl(s.licenseUrl) ? <a href={s.licenseUrl} target="_blank" rel="noreferrer">{s.license}</a> : s.license}</>}</p>)}
            <p><a href="https://github.com/orgonag/RailwayWeatherPrediction/blob/main/research/birch/drainage-method.md" target="_blank" rel="noreferrer">Basin calculation and checks ↗</a></p>
            {municipality.data && <p><a href={municipality.data.properties?.sourceUrl} target="_blank" rel="noreferrer">{municipality.data.properties?.source || 'Municipal boundary source'}</a></p>}
          </details>}
        </div>
        <section className="birch-evidence" aria-label="Section evidence">
          {isWeek && <div className="birch-time birch-week"><h2>April 15–21, 2026</h2>
            <label htmlFor="birch-week-day">Show posts through the end of</label>
            <select id="birch-week-day" value={weekDay} onChange={e=>setWeekDay(Number(e.target.value))}>
              {weekDates.map((day,i)=><option key={day} value={i}>{day} CST</option>)}
            </select></div>}
          {isReplay && <div className="birch-time">
            <label htmlFor="birch-time">April 21, 2026 · Saskatchewan time</label>
            <h2>{sectionClock(cutoff)} <small>CST</small></h2>
            <input id="birch-time" type="range" min="0" max="1439" step="1" value={minute} aria-valuetext={sectionClock(cutoff)+' CST'}
              onChange={e=>seek(Number(e.target.value))}/>
            <div className="birch-time-ends"><span>Midnight</span><span>11:59 p.m.</span></div>
            <div className="birch-jumps"><button onClick={()=>{if(minute===1439)setMinute(0);setPlaying(!playing);}}>{playing?'Pause':'Play day'}</button>
              {milestones.filter(m=>m>0).map(m=><button key={m} onClick={()=>seek(m)}>{m===1439?'End of day':sectionClock(SECTION_START+m*60000)}</button>)}</div>
          </div>}
          <div className={'birch-result '+(status||'quiet')}><p className="birch-kicker">{isReplay ? 'Section at this time' : isWeek ? 'Section through '+weekDates[weekDay] : 'Section · past seven days'}</p>
            <h2>{status ? routingLabels[status] : !search.data ? (search.failed?'Search data unavailable':'Loading reports…') : 'No reviewed section report'}</h2>
            {status==='area' && <p>Municipal road flooding was reported. The affected roads and track conditions are unknown.</p>}
            {status==='upstream' && <p>A reviewed flood location falls inside the modelled drainage area for this crossing.</p>}
            {status==='direct' && <p>A reviewed source identifies the rail crossing itself.</p>}
            {!status && search.data && <p>Search coverage is incomplete. Only reviewed, located evidence can raise a section watch.</p>}
            {search.data && geometry.data && <small>{new Set(reports.filter((_,i)=>classes[i]==='upstream').map(r=>r.originalUrl)).size} upstream · {new Set(reports.filter((_,i)=>classes[i]==='direct').map(r=>r.originalUrl)).size} at the crossing · reviewed originals</small>}
          </div>
          {isReplay && gauge.data && <div className="birch-flow"><div><h3>Birch Creek gauge</h3>
            <strong>{latest?.flow != null ? latest.flow.toFixed(1)+' m³/s' : 'Flow unavailable'}</strong></div>
            <p>{latest ? 'Measured '+sectionClock(latest.at)+' CST' : 'No reading by this time'}
              {comparison && comparison!==latest && ' · '+comparison.flow?.toFixed(1)+' m³/s at '+sectionClock(comparison.at)}</p>
            <FlowChart readings={water} asOf={cutoff}/><a href={gauge.data.sourceUrl} target="_blank" rel="noreferrer">Provisional gauge readings ↗</a></div>}
          {isReplay && gauge.failed && <p>Gauge archive unavailable. <button onClick={gauge.retry}>Retry gauge</button></p>}
          <h3>{isReplay ? 'Public posts by this time' : isWeek ? 'Publisher and community posts' : 'Reviewed public posts'}</h3>
          {!!reports.length && <p><strong>{reports.length+shareCount} {isWeek ? 'reviewed' : 'verified public'} {reports.length+shareCount===1?'post':'posts'}</strong> · {originals} underlying {originals===1?'report':'reports'}
            {shareCount>0 && <> · includes {shareCount} public {shareCount===1?'reshare':'reshares'} from share histories</>}</p>}
          {isReplay && amplification.failed && <p>Public share-history counts unavailable. <button onClick={amplification.retry}>Retry counts</button></p>}
          {search.failed && <p role="status">Search update unavailable. <button onClick={search.retry}>Retry search</button></p>}
          {isLive && search.data && <p>Last checked {timeLabel(search.data.checkedAt)} CST{Date.now()-Date.parse(search.data.checkedAt)>6*3_600_000?' · overdue':''}.</p>}
          {search.data && !reports.length && <p>No dated original in the reviewed set for this window.</p>}
          {reports.map((r,i)=>{
            const publisherShares = shares.filter(s=>s.originalUrl===r.sourceUrl);
            const isAgencyPost = new URL(r.sourceUrl).hostname === 'x.com' && new URL(r.originalUrl).hostname === 'wsask.ca';
            return <article className="birch-post" key={r.sourceUrl}>
            <div><strong>{r.sourceLabel || r.location}</strong><span className={'birch-route '+classes[i]}>{isAgencyPost && classes[i]==='regional' ? r.hazard : routingLabels[classes[i]]}</span></div>
            <small>Published {isReplay ? sectionClock(r.publishedAt) : timeLabel(r.publishedAt)} CST</small>
            <p>{r.summary}</p><a href={r.sourceUrl} target="_blank" rel="noreferrer">{isAgencyPost ? 'Original X post' : r.sourceUrl===r.originalUrl ? 'Original post' : 'Publisher’s share'} ↗</a>
            {r.sourceUrl!==r.originalUrl && <> · <a href={r.originalUrl} target="_blank" rel="noreferrer">{isAgencyPost ? 'Agency bulletin' : 'Same underlying notice'} ↗</a></>}
            {publisherShares.filter(s=>s.context).map(s=><p key={s.publishedAt}>
              <strong>{sectionClock(s.publishedAt)} CST · Public reshare</strong><br/>{s.context}
            </p>)}
            {!!publisherShares.length && <details className="birch-shares">
              <summary>Public reshares by this time ({publisherShares.reduce((n,s)=>n+s.count,0)})</summary>
              <p>{publisherShares.map(s=>sectionClock(s.publishedAt)+(s.count>1?' × '+s.count:'')).join(' · ')} CST</p>
              <small>Verified in this publisher’s public share history. Each copy links back to the same underlying notice.</small>
            </details>}
          </article>;})}
          {isReplay && <p className="birch-note">Counts cover the public posts we could verify. Replay uses publication and measurement times. Historical app receipt times are unknown. Drainage uses mapping available today.</p>}
          {isWeek && <p className="birch-note">The week uses each post’s publication time. Historical app receipt is unknown. <a href={SECTION_HASH}>View April 21 gauge readings and public reshares ↗</a></p>}
          {isWeek && <p><a href="https://github.com/orgonag/RailwayWeatherPrediction/blob/main/research/tisdale/armley-flood-study.md" target="_blank" rel="noreferrer">Armley flood study · April 29–May 5 ↗</a></p>}
          <p><a href="#field-report">Save a public link for review on this device ↗</a></p>
          {search.data && <SearchCoverage data={search.data} asOf={cutoff}/>}
          {!isLive && <details className="birch-coverage"><summary>Highway 16 photo and search limits</summary>
            <p>The April 21 Elfros notice named no road. We could not verify an April 15–21 original showing water beside the railway.</p>
            <p>The Saskatchewan Highway Hotline posted a washout photo April 22 at 3:00 p.m. CST. Water was eroding a road edge. The caption gives no location and the railway cannot be identified in the image. <a href="https://www.facebook.com/photo/?fbid=1408769087959228&amp;set=a.253102363525912" target="_blank" rel="noreferrer">April 22 Highway Hotline photo ↗</a></p>
            <p>The Hotline’s 4:00 p.m. April 21 post warned of wind, freezing rain and snow across the province. <a href="https://www.facebook.com/SaskatchewanHighwayHotline/posts/pfbid02G9ASV3UfHpeatuTV2YUHdNS2BuMiP6xWMoEEqYhSj3ewTmcTQzFFSu36mk3rCiNcl" target="_blank" rel="noreferrer">April 21 weather advisory ↗</a></p>
            <p>The municipality identified a separate June 30 photo as Highway 16 east of Highway 35. <a href="https://www.facebook.com/permalink.php?story_fbid=pfbid02XzGvjTgpcGH1Q3usJJ2q4WqCMDvLCpYnLQ13R89C1Cgae4hKTh4afzTa39pJeWF8l&id=100076425725712" target="_blank" rel="noreferrer">June 30 municipal photo ↗</a></p>
            <p>Share totals include only publicly visible, dated copies found in the publishers’ share histories. Additional posts may have been private, removed or missed by search.</p>
            <p><a href="https://github.com/orgonag/RailwayWeatherPrediction/blob/main/research/birch/share-history.md" target="_blank" rel="noreferrer">How the public shares were counted ↗</a></p>
          </details>}
        </section>
      </div>
    </div>
  </main>;
}
