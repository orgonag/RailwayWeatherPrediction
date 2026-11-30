// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import WashoutStudies from '../src/components/WashoutStudies';
import {buildEvidence} from '../src/lib/analysis';

const archive=vi.hoisted(()=>({data:null as unknown, failed:false, retry:vi.fn()}));
vi.mock('../src/lib/useDataFile',()=>({useDataFile:()=>archive}));

function example(id:string) {
  const local={id:id+'-fb', kind:'local', watch:true, label:id+' municipal report', at:'2010-05-03T15:00:00Z',
    detail:'Water crossed local roads.', platform:'Facebook', url:'https://example.org/'+id+'/fb',
    footprint:'The municipality overlaps the mapped catchment.', affected:['Example East line']};
  const advisory={...local,id:id+'-x',kind:'advisory',label:id+' regional warning', at:'2010-04-27T15:00:00Z',
    detail:'A high-flow warning covers the region.',platform:'X',url:'https://example.org/'+id+'/x'};
  return {id, name:id, sectionWatch:{firstLocalWater:local,events:[advisory,local]}};
}

afterEach(()=>{cleanup();vi.unstubAllEnvs();vi.unstubAllGlobals();archive.data=null;archive.failed=false;archive.retry.mockClear();});

it('offers the known cases and comparison even if the archived examples are unavailable',()=>{
  archive.failed=true;
  render(<WashoutStudies/>);
  for(const [name,href] of [['Open Birch Creek replay','#birch-section'],['Open Armley replay','#armley-section'],
    ['Compare inspection watches','#compare-crossings'],['Browse the Elfros posts','#birch-week']]){
    expect(screen.getByRole('link',{name:new RegExp(name)}).getAttribute('href')).toBe(href);
  }
  fireEvent.click(screen.getByRole('button',{name:'Retry'}));
  expect(archive.retry).toHaveBeenCalledTimes(1);
});

it('keeps the AI evidence pinned to the selected post, without future publications or automatic model calls',async()=>{
  archive.data={sites:[example('birch'),example('armley')]};
  vi.stubEnv('VITE_AI_ENDPOINT','https://example.org/gateway');
  const transport=vi.fn();
  vi.stubGlobal('fetch',transport);
  render(<WashoutStudies/>);
  expect(screen.getByRole('link',{name:'birch municipal report'}).getAttribute('href')).toBe('https://example.org/birch/fb');
  fireEvent.click(screen.getByText('Try AI with this evidence'));
  fireEvent.click(screen.getByRole('checkbox'));
  expect((screen.getByRole('button',{name:'Generate AI assessment'}) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.change(screen.getByLabelText('Case'),{target:{value:'armley'}});
  fireEvent.change(screen.getByLabelText('Source'),{target:{value:'agency'}});
  const source=screen.getByRole('link',{name:'armley regional warning'});
  expect(source.getAttribute('href')).toBe('https://example.org/armley/x');
  expect(screen.queryByText('Water crossed local roads.')).toBeNull();
  fireEvent.click(screen.getByText('Try AI with this evidence'));
  expect((screen.getByRole('button',{name:'Generate AI assessment'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText('Inspect the full prompt and evidence'));
  const prompt=document.querySelector('.evidence-json')!.textContent!;
  expect(prompt).toContain(buildEvidence({}).split('EVIDENCE (JSON)')[0]);
  const snapshot=JSON.parse(prompt.split('EVIDENCE (JSON):\n')[1]);
  expect(snapshot.asOf).toBe('2010-04-27T15:00:00Z');
  expect(snapshot.context.report.sourceUrl).toBe('https://example.org/armley/x');
  expect(snapshot.context.report.eventAt).toBeNull();
  expect(prompt).not.toContain('example.org/armley/fb');
  expect(transport).not.toHaveBeenCalled();
});

it('uses the selected public post for a requested model assessment and clears it on case change',async()=>{
  archive.data={sites:[example('birch'),example('armley')]};
  vi.stubEnv('VITE_AI_ENDPOINT','https://example.org/gateway');
  const request=vi.fn().mockResolvedValue(Response.json({text:'Sample assessment for the examined public report.',
    metadata:{model:'example-reasoner', generatedAt:'2014-01-01T12:00:00Z', evidenceAsOf:'2010-05-03T15:00:00Z', evidenceSha256:'a'.repeat(64)}}));
  vi.stubGlobal('fetch',request);
  render(<WashoutStudies/>);
  fireEvent.click(screen.getByText('Try AI with this evidence'));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button',{name:'Generate AI assessment'}));
  expect(await screen.findByText('Sample assessment for the examined public report.')).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(1);
  const context=JSON.parse(request.mock.calls[0][1].body).context;
  expect(context.report.sourceUrl).toBe('https://example.org/birch/fb');
  expect(context.generatedAt).toBe(context.report.publishedAt);
  expect(context.observations).toBeUndefined();
  fireEvent.change(screen.getByLabelText('Case'),{target:{value:'armley'}});
  expect(screen.queryByText('Sample assessment for the examined public report.')).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});
