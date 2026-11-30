// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import ArmleySection from '../src/components/ArmleySection';
import {parseDrainage, parseReplay, relation, type ArmleyReport} from '../src/components/ArmleyData';
import type {Polygon} from 'geojson';

vi.mock('../src/components/ArmleyDrainageMap',()=>({default:({selected,reports}:{selected:{properties:{bridgeId:string}},reports:ArmleyReport[]})=>
  <span>{selected.properties.bridgeId+' map, '+reports.filter(r=>r.scene).length+' mapped reports'}</span>}));

const point={type:'Point',coordinates:[0,0]};
const shape:Polygon={type:'Polygon',coordinates:[
  [[0,0],[2,0],[2,2],[0,2],[0,0]],
  [[.8,.8],[1.2,.8],[1.2,1.2],[.8,1.2],[.8,.8]],
]};
const features=[
  ...['B1','B2','B3','B4'].map((id,i)=>({type:'Feature',geometry:point,
    properties:{kind:'crossing',bridgeId:id,estimatedMp:50+i,name:'Example '+id,status:i===3?'unresolved':'modelled',areaKm2:i===3?null:4,note:'Example bridge detail'}})),
  ...['B1','B2','B3'].map(id=>({type:'Feature',properties:{kind:'crossing-catchment',bridgeId:id},geometry:shape})),
];
const geo={type:'FeatureCollection',drainage:{method:'Example terrain.',limitations:'Example check.',sources:[],edgeToleranceM:50},features};
const report:ArmleyReport={id:'example-notice',title:'Sample road report',sourceLabel:'Example district',sourceUrl:'https://example.org/notice',
  kind:'social',scope:'local',location:'Example road',publishedAt:'2026-05-06T20:25:00-06:00',observedAt:'2026-05-06T19:00:00-06:00',
  summary:'A local lane was closed.',revisions:[{publishedAt:'2026-05-07T10:15:00-06:00',summary:'The lane reopened.'}],
  scene:{coordinates:[.4,.4],uncertaintyMetres:20,method:'Example mapped site.'}};
const archive={startAt:'2026-04-28T06:00:00Z',endExclusive:'2026-05-08T06:00:00Z',timezone:'America/Regina',notes:[],
  reports:[report], gauge:{name:'Sample gauge',station:'example',status:'Provisional',stageAvailability:'Only discharge was archived.',
    sourceUrl:'https://example.org/gauge',readings:[
      {at:'2026-05-06T20:00:00-06:00',flow:35.7,level:null},{at:'2026-05-07T12:00:00-06:00',flow:18.4,level:null},
    ]}};
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

it('matches reported sites only with adequate precision and a supported polygon, including holes',()=>{
  expect(relation(report,shape,50)).toBe('Inside modelled drainage');
  expect(relation({...report,scene:{...report.scene!,coordinates:[1,1]}},shape,50)).toBe('Outside modelled drainage');
  expect(relation({...report,scene:{...report.scene!,coordinates:[.8001,1]}},shape,50)).toBe('Near the drainage boundary');
  expect(relation(report,undefined,50)).toBe('Drainage link unresolved');
  expect(relation(report,shape,undefined)).toBe('Drainage link unresolved');
  expect(parseReplay({...archive,reports:[{...report,sourceUrl:'javascript:alert(1)'}]})).toBeNull();
  expect(parseDrainage({features:[]})).toBeNull();
});
it('replays source publication, edits and gauge readings independently with four selectable bridges',async()=>{
  vi.stubGlobal('fetch',async(input:string)=>Response.json(String(input).includes('drainage')?geo:archive));
  render(<ArmleySection initialBridgeId="B2"/>);
  await screen.findByText('B2 map, 1 mapped reports');
  expect(screen.getByText('35.7 m³/s')).toBeTruthy();
  expect(screen.getByText('Stage unavailable')).toBeTruthy();
  expect(screen.queryByText('The lane reopened.')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:/Thu May 7/}));
  expect(screen.getByText('The lane reopened.')).toBeTruthy();
  expect(screen.getByText('18.4 m³/s')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Date',{exact:true}),{target:{value:'2026-05-06'}});
  fireEvent.change(screen.getByLabelText('Time',{exact:true}),{target:{value:'20:24'}});
  expect(screen.getByText('B2 map, 0 mapped reports')).toBeTruthy();
  expect(screen.queryByText('Sample road report')).toBeNull();
  fireEvent.change(screen.getByLabelText('Time',{exact:true}),{target:{value:'20:25'}});
  expect(screen.getByText('A local lane was closed.')).toBeTruthy();
  expect(screen.getByText('Inside modelled drainage')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:/B4 · calculated mile/}));
  expect(screen.getByText('Drainage unresolved')).toBeTruthy();
  expect(screen.getByText('Drainage link unresolved')).toBeTruthy();
  expect(screen.getByText('35.7 m³/s')).toBeTruthy();
});
it('keeps the archive usable if drainage data cannot load',async()=>{
  vi.stubGlobal('fetch',async(input:string)=>String(input).includes('drainage')?new Response('missing',{status:404}):Response.json(archive));
  render(<ArmleySection/>);
  await screen.findByRole('button',{name:'Retry map'});
  await screen.findByText('35.7 m³/s');
  expect(screen.getByText('Drainage link unresolved')).toBeTruthy();
});
