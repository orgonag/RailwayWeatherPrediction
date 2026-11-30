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
const study={name:'Example valley',startAt:'2004-04-01T06:00:00Z',endExclusive:'2004-04-05T06:00:00Z',
  station:'Sample gauge',gaugeRelation:'Example gauge sits upstream.',gaugeSourceUrl:source,coverage:'Example hourly series.',
  socialCounts:{facebook:1,x:1},baseline:{years:[2001,2002],validDays:100,expectedDays:110,sourceUrl:source},
  context:[{at:older,platform:'Facebook',label:'Example road post',detail:'An observed road event.',url:source}]};
function scenarios(rows:typeof crossing[] | (typeof unresolved)[]){
  return [80,90,95].map(percentile=>({percentile,thresholdM3s:percentile/10,
    crossings:rows.map(r=>percentile===95 && r.id!=='B4'
      ? {...r,gaugeStatus:'no-flag',gaugeAt:null,gainMinutes:null} : r)}));
}
const bundle={schemaVersion:1,timezone:'America/Regina',rule:{label:'Sample percentile',description:'Uses earlier flow values.',socialRule:'Uses dated, located originals.'},
  notes:['Original gauge publication time is unknown.'],sites:[
    {...study,id:'birch',replayHash:'#birch-section',sensitivity:scenarios([crossing])},
    {...study,name:'Example basin',id:'armley',replayHash:'#armley-section',sensitivity:scenarios([unresolved])},
  ]};
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

it('shows signed gains, unresolved assets and evidence, and changes the scenario for both studies',async()=>{
  vi.stubGlobal('fetch',async()=>Response.json(bundle));
  render(<CrossingComparison/>);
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

it('rejects unknown routes, missing cutoffs and unsafe links, and offers retry after a failed load',async()=>{
  const copy=structuredClone(bundle);
  copy.sites[0].context[0].url='javascript:invalid';
  expect(parseComparison(copy)).toBeNull();
  expect(parseComparison({...bundle,sites:[{...bundle.sites[0],replayHash:'#unrelated'},bundle.sites[1]]})).toBeNull();
  const missing=structuredClone(bundle);
  missing.sites[0].sensitivity[0].crossings[0].gaugeAt=null;
  expect(parseComparison(missing)).toBeNull();
  const fetch=vi.fn().mockResolvedValueOnce(new Response('',{status:503})).mockResolvedValueOnce(Response.json(bundle));
  vi.stubGlobal('fetch',fetch);
  render(<CrossingComparison/>);
  expect(await screen.findByRole('heading',{name:'Birch Creek and Armley'})).toBeTruthy();
  fireEvent.click(await screen.findByRole('button',{name:'Retry comparison'}));
  expect(await screen.findByRole('table')).toBeTruthy();
});
