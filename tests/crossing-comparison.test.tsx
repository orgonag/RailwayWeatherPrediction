// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import CrossingComparison, {parseComparison} from '../src/components/CrossingComparison';

const older='2004-04-02T10:00:00Z';
const newer='2004-04-02T12:00:00Z';
const source='https://example.org/archive';
const crossing={id:'west',label:'Example western crossing',gaugeStatus:'flagged',gaugeAt:newer,
  combinedStatus:'flagged',combinedAt:older,gainMinutes:120,gaugeEvidence:'Sample flow exceeded the research threshold.',
  socialEvidence:'A located report was published earlier.',socialUrl:'https://example.org/original'};
const unresolved={...crossing,id:'B4',label:'Example northern crossing',gaugeStatus:'unresolved',gaugeAt:null,
  combinedStatus:'unresolved',combinedAt:null,gainMinutes:null,socialUrl:null};
const advisory={id:'advisory',at:older,platform:'Water agency',label:'Example runoff advisory',detail:'Heavy runoff is expected in the valley.',
  url:source,footprint:'The advisory covers the section drainage.',kind:'advisory',affected:['Example valley section'],watch:true};
const outlook={...advisory,id:'outlook',kind:'outlook',watch:false,label:'Sample spring outlook',at:'2004-04-01T10:00:00Z',detail:'A wet spring is possible.'};
const local={...advisory,id:'report',kind:'local',at:'2004-04-02T11:30:00Z',platform:'Facebook',label:'Sample road report',detail:'A road authority reported water across a road.'};
const closure={...local,id:'closure',at:'2004-04-02T11:00:00Z',platform:'News',label:'Sample closure notice',detail:'A road was closed.',footprint:'The road notice gives no cause for the closure.'};
const watch={label:'Example drainage',scope:'The railway crosses the valley.',events:[advisory,outlook,local],
  firstRegional:outlook,firstAdvisory:advisory,firstPublic:advisory,firstSocial:local,firstLocal:local,firstLocalWater:local};
const prior={...advisory,at:'2004-03-22T12:30:00Z',timeBasis:'public-by',confirmationUrl:'https://example.org/report',label:'Sample earlier melt advisory',detail:'Heavy runoff was also forecast during an earlier melt period.'};
const study={name:'Example valley',startAt:'2004-04-01T06:00:00Z',endExclusive:'2004-04-05T06:00:00Z',
  station:'Sample gauge',gaugeRelation:'Example gauge sits upstream.',gaugeSourceUrl:source,coverage:'Example hourly series.',
  socialCounts:{facebook:1,x:1},baseline:{years:[2001,2002],validDays:100,expectedDays:110,sourceUrl:source},
  context:[{at:older,platform:'Facebook',label:'Example road post',detail:'An observed road event.',url:source}]};
function scenarios(rows:typeof crossing[] | (typeof unresolved)[]){
  return [80,90,95].map(percentile=>({percentile,thresholdM3s:percentile/10,
    sectionWatch:{gaugeStatus:percentile===95?'no-flag':'flagged',gaugeAt:percentile===95?null:newer,
      combinedStatus:'flagged',combinedAt:older,combinedSource:'public',gainMinutes:percentile===95?null:120},
    crossings:rows.map(r=>percentile===95 && r.id!=='B4'
      ? {...r,gaugeStatus:'no-flag',gaugeAt:null,gainMinutes:null} : r)}));
}
const bundle={schemaVersion:1,timezone:'America/Regina',rule:{label:'Sample percentile',description:'Uses earlier flow values.',socialRule:'Uses dated, located originals.'},
  notes:['Original gauge publication time is unknown.'],sites:[
    {...study,id:'birch',sectionWatch:watch,replayHash:'#birch-section',sensitivity:scenarios([crossing])},
    {...study,name:'Example basin',id:'armley',priorRegionalContexts:[prior],sectionWatch:{...watch,firstSocial:null,firstLocal:closure,firstLocalWater:null,events:[outlook,advisory,closure]},replayHash:'#armley-section',sensitivity:scenarios([unresolved])},
  ]};
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

it('opens with the section watch and separates regional readiness, public advisories, local evidence and gauges',async()=>{
  vi.stubGlobal('fetch',async()=>Response.json(bundle));
  render(<CrossingComparison/>);
  const card=within(await screen.findByRole('article',{name:'Example valley inspection watch'}));
  expect(screen.getByRole('button',{name:'Track sections'}).getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByRole('table')).toBeNull();
  const first=card.getByRole('heading',{name:'First watch without a gauge in the study window'}).parentElement!;
  expect(first.querySelector('time')?.dateTime).toBe(older);
  expect(within(first).getByText(advisory.footprint)).toBeTruthy();
  expect(within(first).getByRole('link').getAttribute('href')).toBe(advisory.url);
  expect(card.getByText('Facebook and X only').nextElementSibling?.querySelector('time')?.dateTime).toBe(local.at);
  expect(card.getByText('Facebook · 30 min before gauge')).toBeTruthy();
  expect(card.getByText('Gauge only').nextElementSibling?.querySelector('time')?.dateTime).toBe(newer);
  expect(card.getByText('Gauge and public reports').nextElementSibling?.querySelector('time')?.dateTime).toBe(older);
  expect(card.getByText('2 h earlier')).toBeTruthy();
  expect(card.getByText('Earlier regional heads-up').parentElement?.querySelector('time')?.dateTime).toBe(outlook.at);
  expect(card.getByRole('link',{name:'Open Example valley replay map'}).getAttribute('href')).toBe('#birch-section');
  const other=within(screen.getByRole('article',{name:'Example basin inspection watch'}));
  expect(other.getByText('No qualifying post')).toBeTruthy();
  expect(other.getByText('No local water report found in the study window.')).toBeTruthy();
  expect(other.getByRole('heading',{name:'First local water report'})).toBeTruthy();
  expect(other.getByText('Local disruption').parentElement?.querySelector('time')?.dateTime).toBe(closure.at);
  const previous=other.getByRole('heading',{name:'Regional warnings before this study'}).parentElement!;
  expect(previous.querySelector('time')?.dateTime).toBe(prior.at);
  expect(previous.querySelector('strong')?.textContent).toMatch(/^By /);
  expect(within(previous).getByRole('link',{name:/Sample earlier melt advisory/}).getAttribute('href')).toBe(prior.url);
  expect(within(previous).getByRole('link',{name:/Contemporary report/}).getAttribute('href')).toBe(prior.confirmationUrl);
  fireEvent.click(card.getByText('Section evidence and locations'));
  expect([...card.getByRole('list').querySelectorAll('time')].map(e=>e.dateTime)).toEqual([outlook.at,advisory.at,local.at]);
  fireEvent.click(screen.getByRole('radio',{name:'95th percentile'}));
  expect(card.getByText('Gauge only').nextElementSibling?.textContent).toBe('No flag in window');
  expect(card.queryByText(/before gauge/)).toBeNull();
  expect(card.getByText('Gauge and public reports').nextElementSibling?.querySelector('time')?.dateTime).toBe(older);
  expect(card.getByText('Unknown')).toBeTruthy();
});

it('shows signed gains, unresolved assets and evidence, and changes the scenario for both studies',async()=>{
  vi.stubGlobal('fetch',async()=>Response.json(bundle));
  render(<CrossingComparison/>);
  fireEvent.click(await screen.findByRole('button',{name:'Specific crossings'}));
  const table=await screen.findByRole('table');
  expect((screen.getByRole('radio',{name:'90th percentile'}) as HTMLInputElement).checked).toBe(true);
  expect(within(table).getByText('2 h earlier')).toBeTruthy();
  expect(within(table).getAllByText('Drainage unresolved')).toHaveLength(2);
  expect(within(table).getByText('Unknown')).toBeTruthy();
  fireEvent.click(within(table).getByRole('button',{name:'Show evidence for Example western crossing'}));
  expect(within(table).getByRole('link',{name:'Original post ↗'}).getAttribute('href')).toBe(crossing.socialUrl);
  fireEvent.click(screen.getByRole('radio',{name:'95th percentile'}));
  expect(within(table).getByText('No flag in window')).toBeTruthy();
  expect(within(table).queryByText('2 h earlier')).toBeNull();
  expect(screen.getAllByText(/· 9.5 m³\/s/)).toHaveLength(2);
  expect(within(table).getByText('A located report was published earlier.')).toBeTruthy();
  const evidence=screen.getByRole('region',{name:'Example valley'});
  fireEvent.click(within(evidence).getByText('View dated evidence'));
  expect(within(evidence).getByText('Example road post')).toBeTruthy();
});

it('opens the existing crossing comparison for archives without section watches',async()=>{
  const sites=bundle.sites.map(s=>({...s,sectionWatch:undefined,sensitivity:s.sensitivity.map(q=>({...q,sectionWatch:undefined}))}));
  vi.stubGlobal('fetch',async()=>Response.json({...bundle,sites}));
  render(<CrossingComparison/>);
  expect(await screen.findByRole('table')).toBeTruthy();
  expect(screen.queryByRole('group',{name:'Inspection scope'})).toBeNull();
});

it('rejects unknown routes, missing cutoffs and unsafe links, and offers retry after a failed load',async()=>{
  const copy=structuredClone(bundle);
  copy.sites[0].context[0].url='javascript:invalid';
  expect(parseComparison(copy)).toBeNull();
  const unsafe=structuredClone(bundle);
  unsafe.sites[0].sectionWatch.firstPublic.url='javascript:invalid';
  expect(parseComparison(unsafe)).toBeNull();
  expect(parseComparison({...bundle,sites:[{...bundle.sites[0],replayHash:'#unrelated'},bundle.sites[1]]})).toBeNull();
  const missing=structuredClone(bundle);
  missing.sites[0].sensitivity[0].crossings[0].gaugeAt=null;
  expect(parseComparison(missing)).toBeNull();
  const fetch=vi.fn().mockResolvedValueOnce(new Response('',{status:503})).mockResolvedValueOnce(Response.json(bundle));
  vi.stubGlobal('fetch',fetch);
  render(<CrossingComparison/>);
  expect(await screen.findByRole('heading',{name:'Birch Creek and Armley'})).toBeTruthy();
  fireEvent.click(await screen.findByRole('button',{name:'Retry comparison'}));
  expect(await screen.findByRole('article',{name:'Example valley inspection watch'})).toBeTruthy();
});
